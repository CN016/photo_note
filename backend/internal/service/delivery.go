package service

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"path"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/filestore"
	"github.com/photo-nini/backend/internal/imagecompress"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/security"
	"github.com/photo-nini/backend/internal/store"
	"github.com/photo-nini/backend/internal/tenant"
)

// DeliveryRepository 将任务锁、租户查询和持久化事务置于同一边界，便于验证并发流转。
type DeliveryRepository interface {
	ListDeliveries(context.Context, *uuid.UUID) ([]model.DeliveryTask, error)
	FindProject(context.Context, uuid.UUID, uuid.UUID) (model.Project, error)
	DeliveryPhotoForRead(context.Context, uuid.UUID, uuid.UUID, bool, bool) (model.DeliveryPhoto, error)
	PurgeDeliveryPhotos(context.Context, uuid.UUID, []uuid.UUID, int) (int, error)
	PendingDeliveryPurges(context.Context) ([]model.DeliveryPhoto, error)
	FinishDeliveryPurge(context.Context, model.DeliveryPhoto, bool) error
	CreateDelivery(context.Context, *model.DeliveryTask) error
	ResolveDelivery(context.Context, string) (model.DeliveryTask, error)
	DeliveryTransaction(context.Context, uuid.UUID, bool, func(*store.DeliveryBundle) error) error
	RateDeliveryPhotos(context.Context, uuid.UUID, []uuid.UUID, int) (int, error)
}

// DeliveryService 管理私有交付资源；压缩并发槽限制图片解码的内存峰值。
type DeliveryService struct {
	repository DeliveryRepository
	files      *FileService
	config     *RuntimeConfigService
	passwords  *security.PasswordManager
	maxUpload  int64
	slots      chan struct{}
	rateMu     sync.Mutex
	rates      map[string]deliveryRate
}
type deliveryRate struct {
	Until time.Time
	Count int
}

// NewDeliveryService 复用现有文件授权、统一配置和 Argon2id，不创建永久公开副本。
func NewDeliveryService(r DeliveryRepository, f *FileService, c *RuntimeConfigService, p *security.PasswordManager, max int64) *DeliveryService {
	return &DeliveryService{repository: r, files: f, config: c, passwords: p, maxUpload: max, slots: make(chan struct{}, 1), rates: map[string]deliveryRate{}}
}

// DeliveryTaskView 显式补充业务 UUID，隐藏数据库内部主键和秘密配置。
type DeliveryTaskView struct {
	model.DeliveryTask
	BusinessID    uuid.UUID `json:"business_id"`
	UpdatedAt     time.Time `json:"updated_at"`
	Shared        bool      `json:"shared"`
	HasAccessCode bool      `json:"has_access_code"`
	InternalNote  string    `json:"internal_note,omitempty"`
}

// DeliveryPhotoView 只暴露资产 UUID，不暴露物理 storekey。
type DeliveryPhotoView struct {
	model.DeliveryPhoto
	BusinessID uuid.UUID `json:"business_id"`
}

// DeliveryDetail 返回当前任务的受控工作集；公开响应经裁剪，不暴露历史轮次和操作记录。
type DeliveryDetail struct {
	Task      DeliveryTaskView       `json:"task"`
	Photos    []DeliveryPhotoView    `json:"photos"`
	Rounds    []model.DeliveryRound  `json:"rounds"`
	Events    []DeliveryEventView    `json:"events"`
	Preloads  []DeliveryPreloadView  `json:"preloads"`
	Revisions []DeliveryRevisionView `json:"revisions"`
}
type DeliveryEventView struct {
	Action string    `json:"action"`
	Stage  string    `json:"stage"`
	At     time.Time `json:"at"`
}

// DeliveryPreloadView 只提供清单内容和版本；内部主键、用户和任务归属不进入响应。
type DeliveryPreloadView struct {
	Audience    string   `json:"audience"`
	RoundNumber int      `json:"round_number"`
	Version     int      `json:"version"`
	WantedIDs   []string `json:"wanted_ids"`
	SkippedIDs  []string `json:"skipped_ids"`
}

// DeliveryInput 是全量任务设置，归属始终从服务端上下文取得。
type DeliveryInput struct {
	ProjectID        *uuid.UUID `json:"project_id"`
	AllowRevision    *bool      `json:"allow_revision"` // 旧客户端未发送时保留已有设置。
	Title            string     `json:"title"`
	Customer         string     `json:"customer"`
	Description      string     `json:"description"`
	InternalNote     string     `json:"internal_note"`
	LimitMode        string     `json:"limit_mode"`
	SelectionLimit   int        `json:"selection_limit"`
	PublishMinRating int        `json:"publish_min_rating"`
	Deadline         *time.Time `json:"deadline"`
	ExpiresAt        *time.Time `json:"expires_at"`
	AllowOriginal    bool       `json:"allow_original"`
	AllowDownload    bool       `json:"allow_download"`
	AccessCode       string     `json:"access_code"`
	ClearAccessCode  bool       `json:"clear_access_code"`
}

// validateDeliveryInput 限制用户可控文本和数量，避免不可提交的选片规则。
func validateDeliveryInput(in DeliveryInput) error {
	if strings.TrimSpace(in.Title) == "" || utf8.RuneCountInString(in.Title) > 120 || utf8.RuneCountInString(in.Customer) > 120 || utf8.RuneCountInString(in.Description) > 4000 || utf8.RuneCountInString(in.InternalNote) > 4000 || utf8.RuneCountInString(in.AccessCode) > 64 {
		return fault.InvalidRequest("交付名称、说明或访问码格式无效")
	}
	if in.LimitMode != "unlimited" && in.LimitMode != "max" && in.LimitMode != "exact" {
		return fault.InvalidField("limit_mode", "无效的选片数量规则")
	}
	if in.SelectionLimit < 0 || in.SelectionLimit > 10000 || (in.LimitMode != "unlimited" && in.SelectionLimit < 1) {
		return fault.InvalidField("selection_limit", "选片数量不在允许范围")
	}
	// 旧客户端不发送该字段时按 0 处理，由 assignSettings 回落默认值；显式值只允许 1—5。
	if in.PublishMinRating < 0 || in.PublishMinRating > 5 {
		return fault.InvalidField("publish_min_rating", "最低发布星级不在允许范围")
	}
	return nil
}
func taskView(t model.DeliveryTask) DeliveryTaskView {
	return DeliveryTaskView{t, t.BusinessID, t.UpdatedAt, t.ShareHash != nil, t.AccessHash != "", t.InternalNote}
}

// List 返回创建者私有任务，包含业务标识而不泄露分享摘要。
func (s *DeliveryService) List(ctx context.Context, projectID *uuid.UUID) ([]DeliveryTaskView, error) {
	if err := s.validateProject(ctx, projectID); err != nil {
		return nil, err
	}
	items, err := s.repository.ListDeliveries(ctx, projectID)
	out := []DeliveryTaskView{}
	for _, v := range items {
		out = append(out, taskView(v))
	}
	return out, err
}

// validateProject 只接受当前用户在当前空间中可读的有效策划，缺失或跨域一律隐藏存在性。
func (s *DeliveryService) validateProject(ctx context.Context, projectID *uuid.UUID) error {
	if projectID == nil {
		return nil
	}
	scope, err := tenant.Require(ctx)
	if err != nil {
		return err
	}
	_, err = s.repository.FindProject(ctx, scope.UserID, *projectID)
	return err
}

// Create 新建上传阶段任务；访问码为空表示不开启额外口令。
func (s *DeliveryService) Create(ctx context.Context, in DeliveryInput) (DeliveryTaskView, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return DeliveryTaskView{}, err
	}
	if err = validateDeliveryInput(in); err != nil {
		return DeliveryTaskView{}, err
	}
	if err = s.validateProject(ctx, in.ProjectID); err != nil {
		return DeliveryTaskView{}, err
	}
	t := model.DeliveryTask{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: scope.UserID, Stage: "upload", Status: "active", Version: 1, ProjectID: in.ProjectID}
	if err = s.assignSettings(&t, in); err != nil {
		return DeliveryTaskView{}, err
	}
	err = s.repository.CreateDelivery(ctx, &t)
	return taskView(t), err
}

// assignSettings 只在已授权事务中调用；空访问码保留原值，显式清除才移除。
func (s *DeliveryService) assignSettings(t *model.DeliveryTask, in DeliveryInput) error {
	t.Title = strings.TrimSpace(in.Title)
	t.Customer = in.Customer
	t.Description = in.Description
	t.InternalNote = in.InternalNote
	t.LimitMode = in.LimitMode
	t.SelectionLimit = in.SelectionLimit
	// 旧客户端未发送最低星级时保持默认 2，避免把一星废片发布给客户。
	t.PublishMinRating = in.PublishMinRating
	if t.PublishMinRating == 0 {
		t.PublishMinRating = 2
	}
	t.Deadline = in.Deadline
	t.ExpiresAt = in.ExpiresAt
	t.AllowOriginal = in.AllowOriginal
	t.AllowDownload = in.AllowDownload
	if in.AllowRevision != nil {
		t.AllowRevision = *in.AllowRevision
	}
	if in.ClearAccessCode {
		t.AccessHash = ""
	}
	if in.AccessCode != "" {
		h, err := s.passwords.Hash(in.AccessCode)
		if err != nil {
			return err
		}
		t.AccessHash = h
	}
	return nil
}

// Get 的 public 参数仅供已验证分享授权的内部路径使用。
func (s *DeliveryService) Get(ctx context.Context, id uuid.UUID, public bool) (DeliveryDetail, error) {
	out := DeliveryDetail{Photos: []DeliveryPhotoView{}, Rounds: []model.DeliveryRound{}, Events: []DeliveryEventView{}, Preloads: []DeliveryPreloadView{}, Revisions: []DeliveryRevisionView{}}
	err := s.repository.DeliveryTransaction(ctx, id, false, func(b *store.DeliveryBundle) error {
		out.Task = taskView(b.Task)
		allowed := map[string]bool{}
		roundPhotos := map[int][]string{}
		for _, r := range b.Rounds {
			roundPhotos[r.Number] = r.PhotoIDs
			if !public || r.Number == b.Task.CurrentRound {
				out.Rounds = append(out.Rounds, r)
			}
			if r.Number == b.Task.CurrentRound {
				for _, v := range r.PhotoIDs {
					allowed[v] = true
				}
			}
		}
		current := currentFinals(b.Photos)
		for _, p := range b.Photos {
			if !public || (p.Kind == "proof" && allowed[p.BusinessID.String()]) || current[p.BusinessID] {
				view := p
				if public {
					// 摄影师星级是内部筛片依据，不对客户返回；客户使用轮次里的 client_ratings。
					view.Rating = 0
					if view.SourceID != nil && !allowed[view.SourceID.String()] {
						view.SourceID = nil
					}
				}
				out.Photos = append(out.Photos, DeliveryPhotoView{view, p.BusinessID})
			}
		}
		for _, rev := range b.Revisions {
			if public {
				if !current[rev.PhotoID] && (rev.Status != "resolved" || rev.ReplacementID == nil || !current[*rev.ReplacementID]) {
					continue
				}
				// 草稿 ID 与未发布文件一并隐藏，客户只能在新版发布后看到其替换关系。
				if rev.Status != "resolved" {
					rev.ReplacementID = nil
				}
			}
			out.Revisions = append(out.Revisions, DeliveryRevisionView{rev, rev.BusinessID, rev.CreatedAt})
		}
		if public {
			out.Task.ProjectID = nil
			out.Task.InternalNote = ""
			out.Task.Customer = ""
			out.Task.Shared = false
			out.Task.HasAccessCode = false
		} else {
			for _, e := range b.Events {
				out.Events = append(out.Events, DeliveryEventView{e.Action, e.Stage, e.CreatedAt})
			}
		}
		// 预下载清单只保留仍存在的照片；公开路径只返回当前轮的客户清单，不暴露摄影师清单。
		proofIDs := map[string]bool{}
		for _, p := range b.Photos {
			if p.Kind == "proof" {
				proofIDs[p.BusinessID.String()] = true
			}
		}
		for _, p := range b.Preloads {
			if public && (p.Audience != "customer" || p.RoundNumber != b.Task.CurrentRound) {
				continue
			}
			valid := proofIDs
			if p.Audience == "customer" {
				valid = map[string]bool{}
				for _, v := range roundPhotos[p.RoundNumber] {
					valid[v] = true
				}
			}
			out.Preloads = append(out.Preloads, DeliveryPreloadView{Audience: p.Audience, RoundNumber: p.RoundNumber, Version: p.Version, WantedIDs: filterIDs(p.WantedIDs, valid), SkippedIDs: filterIDs(p.SkippedIDs, valid)})
		}
		return nil
	})
	return out, err
}

// filterIDs 去重并只保留当前有效照片，旧轮次或已清理照片不会重新出现在预下载清单。
func filterIDs(ids []string, valid map[string]bool) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, v := range ids {
		if valid[v] && !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}

// DeliveryCommand 为每次管理操作携带乐观版本，避免旧页面覆盖新状态。
type DeliveryCommand struct {
	RevisionID *uuid.UUID     `json:"revision_id"`
	Version    int            `json:"version"`
	Action     string         `json:"action"`
	Value      string         `json:"value"`
	PhotoIDs   []uuid.UUID    `json:"photo_ids"`
	SourceID   *uuid.UUID     `json:"source_id"`
	Settings   *DeliveryInput `json:"settings"`
}

// Command 执行显式状态转换；发布、退回、确认均保留历史轮次。
func (s *DeliveryService) Command(ctx context.Context, id uuid.UUID, in DeliveryCommand) (string, error) {
	token := ""
	err := s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		t := &b.Task
		if in.Version != t.Version {
			return fault.Conflict("任务已更新，请刷新后重试")
		}
		switch in.Action {
		case "settings":
			if in.Settings == nil {
				return fault.InvalidRequest("缺少设置")
			}
			if in.Settings.ProjectID != nil && (t.ProjectID == nil || *in.Settings.ProjectID != *t.ProjectID) {
				return fault.InvalidRequest("不能变更已有任务的策划归属")
			}
			if in.Settings.AllowRevision != nil && !*in.Settings.AllowRevision && pendingRevisions(b) {
				return fault.Conflict("请先处理待办返修")
			}
			if err := validateDeliveryInput(*in.Settings); err != nil {
				return err
			}
			if err := s.assignSettings(t, *in.Settings); err != nil {
				return err
			}
		case "share":
			if t.Status != "active" && t.Status != "completed" || t.ExpiresAt != nil && !t.ExpiresAt.After(time.Now()) {
				return fault.Conflict("请先恢复任务或调整分享有效期")
			}
			if t.CurrentRound < 1 {
				return fault.Conflict("请先发布客户选片，再生成分享链接")
			}
			data := make([]byte, 32)
			if _, err := rand.Read(data); err != nil {
				return err
			}
			token = base64.RawURLEncoding.EncodeToString(data)
			hash := deliveryHash(token)
			t.ShareHash = &hash
		case "revoke":
			t.ShareHash = nil
		case "status":
			if in.Value != "active" && in.Value != "paused" && in.Value != "completed" && in.Value != "archived" && in.Value != "cancelled" {
				return fault.InvalidRequest("无效的任务状态")
			}
			if in.Value == "completed" && t.Stage != "delivered" {
				return fault.Conflict("请先发布精修交付")
			}
			if in.Value == "completed" && pendingRevisions(b) {
				return fault.Conflict("请先处理待办返修")
			}
			t.Status = in.Value
		case "stage":
			if t.Status != "active" {
				return fault.Conflict("请先恢复任务")
			}
			switch in.Value {
			case "upload", "cull":
				if t.CurrentRound > 0 {
					return fault.Conflict("已发布选片，请查看相应页面或明确退回重选")
				}
				t.Stage = in.Value
			case "retouch":
				if t.Stage == "delivered" {
					return fault.Conflict("已发布精修，请直接补传新批次")
				}
				r := currentRound(b)
				if r == nil || r.Status != "confirmed" {
					return fault.Conflict("请先确认客户选片")
				}
				t.Stage = "retouch"
			default:
				return fault.InvalidRequest("请通过发布或确认操作推进此阶段")
			}
		case "group", "link":
			if t.Status != "active" {
				return fault.Conflict("请先恢复任务")
			}
			if len(in.PhotoIDs) == 0 || len(in.PhotoIDs) > 10000 {
				return fault.InvalidRequest("请选择照片")
			}
			found := 0
			if in.Action == "group" && len([]rune(in.Value)) > 120 {
				return fault.InvalidRequest("分组名称过长")
			}
			if in.Action == "link" && in.SourceID != nil {
				valid := false
				for _, p := range b.Photos {
					if p.BusinessID == *in.SourceID && p.Kind == "proof" {
						valid = true
					}
				}
				if !valid {
					return fault.NotFound()
				}
			}
			for i := range b.Photos {
				p := &b.Photos[i]
				if containsUUID(in.PhotoIDs, p.BusinessID) {
					found++
					switch in.Action {
					case "group":
						p.GroupName = in.Value
					case "link":
						if p.Kind != "final" || p.PublishedBatch > 0 || p.PreviousID != nil {
							return fault.Conflict("仅能关联未发布精修")
						}
						p.SourceID = in.SourceID
					}
				}
			}
			if found != len(in.PhotoIDs) {
				return fault.NotFound()
			}
		case "publish", "reopen":
			if t.Status != "active" {
				return fault.Conflict("请先恢复任务")
			}
			old := currentRound(b)
			if pendingRevisions(b) {
				return fault.Conflict("请先处理待办返修")
			}
			if old != nil && in.Action == "publish" {
				return fault.Conflict("当前仍在选片，请使用重新发布")
			}
			if old == nil && in.Action == "reopen" {
				return fault.Conflict("请先发布选片")
			}
			ids := pq.StringArray{}
			for _, p := range b.Photos {
				// 未评星照片保持可发布；已评星照片必须达到任务最低星级，一星废片默认不进客户选片。
				if p.Kind == "proof" && (p.Rating == 0 || p.Rating >= t.PublishMinRating) {
					ids = append(ids, p.BusinessID.String())
				}
			}
			if len(ids) == 0 {
				return fault.Conflict("没有可发布照片")
			}
			if t.LimitMode == "exact" && len(ids) < t.SelectionLimit {
				return fault.Conflict("可选照片少于要求选片数量")
			}
			if t.Deadline != nil && !t.Deadline.After(time.Now()) {
				return fault.Conflict("选片截止时间已过，请调整设置")
			}
			t.CurrentRound++
			r := model.DeliveryRound{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: t.UserID, TaskID: id, Number: t.CurrentRound, Version: 1, Status: "open", PhotoIDs: ids, SelectedIDs: pq.StringArray{}, ClientRatings: model.JSONB(`{}`), Notes: model.JSONB(`{}`), LimitMode: t.LimitMode, SelectionLimit: t.SelectionLimit, Deadline: t.Deadline}
			if old != nil {
				available := map[string]bool{}
				for _, v := range ids {
					available[v] = true
				}
				carried := parseClientRatings(old.ClientRatings)
				if len(carried) == 0 {
					for _, v := range old.SelectedIDs {
						carried[v] = 5
					}
				}
				filteredRatings := map[string]int{}
				for k, v := range carried {
					if available[k] && v >= 1 && v <= 5 {
						filteredRatings[k] = v
					}
				}
				ratingBytes, err := json.Marshal(filteredRatings)
				if err != nil {
					return err
				}
				r.ClientRatings = model.JSONB(ratingBytes)
				r.SelectedIDs = ratingSelectionIDs(ids, filteredRatings)
				// 新一轮只继承仍可见照片的备注与总备注，避免移除的图片或其意见跨轮次泄露。
				var notes map[string]string
				if err = json.Unmarshal(old.Notes, &notes); err != nil {
					return err
				}
				for key := range notes {
					if key != "overall" && !available[key] {
						delete(notes, key)
					}
				}
				if notes != nil {
					data, err := json.Marshal(notes)
					if err != nil {
						return err
					}
					r.Notes = model.JSONB(data)
				}
				// 客户预下载只带入仍在新清单内的照片，已移除或已清理的照片不复活。
				for _, p := range b.Preloads {
					if p.Audience != "customer" || p.RoundNumber != old.Number {
						continue
					}
					wanted := pq.StringArray{}
					skipped := pq.StringArray{}
					for _, v := range p.WantedIDs {
						if available[v] {
							wanted = append(wanted, v)
						}
					}
					for _, v := range p.SkippedIDs {
						if available[v] {
							skipped = append(skipped, v)
						}
					}
					b.Preloads = append(b.Preloads, model.DeliveryPreload{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: t.UserID, TaskID: id, Audience: "customer", RoundNumber: t.CurrentRound, Version: 1, WantedIDs: wanted, SkippedIDs: skipped})
					break
				}
				old.Status = "superseded"
			}
			b.Rounds = append(b.Rounds, r)
			t.Stage = "select"
		case "confirm":
			if t.Status != "active" {
				return fault.Conflict("请先恢复任务")
			}
			r := currentRound(b)
			if r == nil || r.Status != "submitted" {
				return fault.Conflict("客户尚未提交选片")
			}
			r.Status = "confirmed"
			t.Stage = "retouch"
		case "return_revision":
			if err := returnRevision(b, in); err != nil {
				return err
			}
		case "publish_final":
			if t.Status != "active" {
				return fault.Conflict("请先恢复任务")
			}
			r := currentRound(b)
			if r == nil || r.Status != "confirmed" {
				return fault.Conflict("请先确认选片")
			}
			batch := t.LatestBatch
			count := 0
			for i := range b.Photos {
				if b.Photos[i].Kind == "final" && b.Photos[i].PublishedBatch == 0 {
					b.Photos[i].PublishedBatch = batch + 1
					count++
				}
			}
			if count == 0 {
				return fault.Conflict("没有待发布精修")
			}
			t.Stage = "delivered"
			t.LatestBatch = batch + 1
			if resolvePublishedRevisions(b) {
				appendRevisionEvent(b, "revision_resolved")
			}
			t.ReceivedAt = nil
		default:
			return fault.InvalidRequest("不支持的交付操作")
		}
		t.Version++
		b.Events = append(b.Events, model.DeliveryEvent{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: t.UserID, TaskID: id, Action: in.Action, Stage: t.Stage})
		return nil
	})
	return token, err
}

// Rate 批量设置底片星级；不改变任务版本和操作记录，避免快速筛片产生大量历史与大范围重写。
func (s *DeliveryService) Rate(ctx context.Context, id uuid.UUID, photoIDs []uuid.UUID, rating int) (int, error) {
	if rating < 0 || rating > 5 {
		return 0, fault.InvalidField("rating", "星级必须在 0—5 之间")
	}
	if len(photoIDs) == 0 || len(photoIDs) > 10000 {
		return 0, fault.InvalidRequest("请选择照片")
	}
	return s.repository.RateDeliveryPhotos(ctx, id, photoIDs, rating)
}

// Purge 只有整批在任务锁内通过校验并提交后才会离开工作区；物理回收由后台按归属重试。
func (s *DeliveryService) Purge(ctx context.Context, id uuid.UUID, photoIDs []uuid.UUID, maxRating int) (int, error) {
	if maxRating < 1 || maxRating > 2 {
		return 0, fault.InvalidField("max_rating", "只能清理一星或二星底片")
	}
	return s.repository.PurgeDeliveryPhotos(ctx, id, photoIDs, maxRating)
}

// cleanPurges 不在事务中删除文件。两份文件均已回收后才删除记录，失败可在下次循环继续。
func (s *DeliveryService) cleanPurges(ctx context.Context) {
	items, err := s.repository.PendingDeliveryPurges(ctx)
	if err != nil {
		return
	}
	for _, p := range items {
		if ctx.Err() != nil {
			return
		}
		scoped := tenant.WithScope(ctx, tenant.Scope{OrgID: p.OrgID, UserID: p.UserID})
		done := true
		for _, key := range []string{p.PreviewKey, p.OriginalKey} {
			if err := s.files.Delete(scoped, key); err != nil && !errors.Is(err, filestore.ErrFileNotFound) {
				done = false
				break
			}
		}
		_ = s.repository.FinishDeliveryPurge(scoped, p, done)
	}
}

// DeliveryPreloadInput 是预下载清单的全量保存请求；版本 0 表示尚未建立服务器记录。
type DeliveryPreloadInput struct {
	Round      int      `json:"round"`
	Version    int      `json:"version"`
	WantedIDs  []string `json:"wanted_ids"`
	SkippedIDs []string `json:"skipped_ids"`
}

// SavePreload 保存客户当前轮或摄影师任务级预下载清单；照片范围由服务端按受众计算。
func (s *DeliveryService) SavePreload(ctx context.Context, id uuid.UUID, audience string, in DeliveryPreloadInput) (int, error) {
	if audience != "customer" && audience != "owner" {
		return 0, fault.InvalidRequest("无效的预下载清单类型")
	}
	if len(in.WantedIDs) > 10000 || len(in.SkippedIDs) > 10000 {
		return 0, fault.InvalidRequest("预下载清单照片过多")
	}
	roundNumber := in.Round
	if audience == "owner" {
		roundNumber = 0
	}
	version := 0
	err := s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		if audience == "owner" && b.Task.Status != "active" {
			return fault.Conflict("任务当前不可修改预下载")
		}
		if audience == "customer" {
			r := currentRound(b)
			if r == nil || r.Number != roundNumber {
				return fault.Conflict("选片轮次已变化，请刷新")
			}
			if b.Task.Status != "active" && b.Task.Status != "completed" {
				return fault.Conflict("当前不能保存预下载")
			}
		}
		valid := map[string]bool{}
		if audience == "owner" {
			for _, p := range b.Photos {
				if p.Kind == "proof" {
					valid[p.BusinessID.String()] = true
				}
			}
		} else {
			r := currentRound(b)
			for _, v := range r.PhotoIDs {
				valid[v] = true
			}
		}
		wanted, err := preloadIDs(in.WantedIDs, valid, "wanted_ids")
		if err != nil {
			return err
		}
		skipped, err := preloadIDs(in.SkippedIDs, valid, "skipped_ids")
		if err != nil {
			return err
		}
		if audience == "customer" {
			skippedSet := map[string]bool{}
			for _, v := range skipped {
				skippedSet[v] = true
			}
			for _, v := range wanted {
				if skippedSet[v] {
					return fault.InvalidRequest("同一张照片不能同时勾选和跳过")
				}
			}
		}
		for i := range b.Preloads {
			p := &b.Preloads[i]
			if p.Audience != audience || p.RoundNumber != roundNumber {
				continue
			}
			if p.Version != in.Version {
				return fault.Conflict("预下载清单已在其他设备更新，请刷新")
			}
			p.WantedIDs = pq.StringArray(wanted)
			p.SkippedIDs = pq.StringArray(skipped)
			p.Version++
			version = p.Version
			return nil
		}
		if in.Version != 0 {
			return fault.Conflict("预下载清单已在其他设备更新，请刷新")
		}
		item := model.DeliveryPreload{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: b.Task.UserID, TaskID: id, Audience: audience, RoundNumber: roundNumber, Version: 1, WantedIDs: pq.StringArray(wanted), SkippedIDs: pq.StringArray(skipped)}
		b.Preloads = append(b.Preloads, item)
		version = 1
		return nil
	})
	return version, err
}

// preloadIDs 校验照片 UUID、去重并限制在服务端计算出的有效清单内。
func preloadIDs(ids []string, valid map[string]bool, field string) ([]string, error) {
	out := make([]string, 0, len(ids))
	seen := map[string]bool{}
	for _, v := range ids {
		if _, err := uuid.Parse(v); err != nil || !valid[v] || seen[v] {
			return nil, fault.InvalidField(field, "预下载清单包含无效、重复或未发布照片")
		}
		seen[v] = true
		out = append(out, v)
	}
	return out, nil
}

// DeliveryUploadOptions 对应可选的返修目标与客户端队列标识，旧版上传不传。
type DeliveryUploadOptions struct {
	RevisionID *uuid.UUID
	UploadID   *uuid.UUID
}

// Upload 在有限解码并发中生成预览。新客户端传入当前轮次用于识别发布后的迟到上传；
// 未传轮次的旧客户端仍按任务版本校验，兼容旧页面但会限制并发上传。
func (s *DeliveryService) Upload(ctx context.Context, id uuid.UUID, version int, round *int, kind, name, group string, source io.Reader, options ...DeliveryUploadOptions) (uuid.UUID, error) {
	var opt DeliveryUploadOptions
	if len(options) > 0 {
		opt = options[0]
	}
	if opt.RevisionID != nil && kind != "final" {
		return uuid.Nil, fault.InvalidRequest("只有精修可以关联返修")
	}
	if kind != "proof" && kind != "final" {
		return uuid.Nil, fault.InvalidRequest("无效的照片类型")
	}
	if len([]rune(group)) > 120 {
		return uuid.Nil, fault.InvalidRequest("分组名称过长")
	}
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	if len(name) > 255 || name == "." || strings.ContainsAny(name, "\r\n\x00") {
		return uuid.Nil, fault.InvalidRequest("无效的文件名")
	}
	cfg, err := s.config.DeliverySettings(ctx)
	if err != nil {
		return uuid.Nil, fault.Unavailable(err)
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		return uuid.Nil, ctx.Err()
	}
	raw, err := io.ReadAll(io.LimitReader(source, s.maxUpload+1))
	if err != nil {
		return uuid.Nil, err
	}
	if int64(len(raw)) > s.maxUpload {
		return uuid.Nil, fault.InvalidRequest("文件超过上传上限")
	}
	preview, err := imagecompress.DeliveryPreview(raw, cfg.PreviewBytes, cfg.LongEdge)
	if err != nil {
		if errors.Is(err, imagecompress.ErrImageDimensions) {
			return uuid.Nil, fault.InvalidRequest("图片像素过大，当前最多支持 8000 万像素；请导出较小尺寸的 JPG 后上传")
		}
		return uuid.Nil, fault.InvalidRequest("图片无法生成预览，请使用有效的 JPG、PNG、WebP 或静态 GIF；RAW 请配套上传 JPG")
	}
	storeType, err := s.config.CurrentFileStoreType(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	key, err := s.files.Store(ctx, storeType, name, bytes.NewReader(raw), s.maxUpload)
	if err != nil {
		return uuid.Nil, err
	}
	pk, err := s.files.Store(ctx, storeType, "preview.jpg", bytes.NewReader(preview), s.maxUpload)
	if err != nil {
		_ = s.files.Delete(context.WithoutCancel(ctx), key)
		return uuid.Nil, err
	}
	photoID := uuid.New()
	savedID := photoID
	digest := sha256.Sum256(raw)
	hash := hex.EncodeToString(digest[:])
	err = s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		if round != nil {
			// 同一轮次内的并发上传共享轮次快照，不因每次上传递增的任务版本互相冲突；
			// 发布/退回会递增 CurrentRound，迟到上传仍会被拒绝。
			if b.Task.CurrentRound != *round {
				return fault.Conflict("任务已更新，请刷新后重试")
			}
		} else if b.Task.Version != version {
			return fault.Conflict("任务已更新，请刷新后重试")
		}
		if b.Task.Status != "active" {
			return fault.Conflict("任务当前不可上传")
		}
		total := int64(len(raw) + len(preview))
		for _, p := range b.Photos {
			total += p.Bytes + int64(p.PreviewBytes)
			if opt.UploadID != nil && p.UploadID != nil && *p.UploadID == *opt.UploadID {
				// 网络超时重试必须是同一上传项，不能因目录中恰有同名文件而误报成功。
				matches := opt.RevisionID == nil && p.PreviousID == nil
				for _, rev := range b.Revisions {
					if opt.RevisionID != nil && rev.BusinessID == *opt.RevisionID && rev.ReplacementID != nil && *rev.ReplacementID == p.BusinessID {
						matches = true
					}
				}
				if !matches || p.Kind != kind || p.Digest != hash || p.GroupName != group || p.Filename != name {
					return fault.Conflict("上传标识已被其他文件使用")
				}
				savedID = p.BusinessID
				return nil
			}
			if p.Kind == kind && p.Digest == hash && p.GroupName == group {
				return fault.Conflict("该文件已上传")
			}
		}
		if len(b.Photos) >= cfg.MaxPhotos {
			return fault.Conflict("照片数量已达上限")
		}
		if total > int64(cfg.MaxTaskBytes) {
			return fault.Conflict("任务存储容量已达上限")
		}
		p := model.DeliveryPhoto{BaseModel: model.BaseModel{BusinessID: photoID}, UserID: b.Task.UserID, TaskID: id, Kind: kind, Filename: name, GroupName: group, OriginalKey: key, PreviewKey: pk, Digest: hex.EncodeToString(digest[:]), Bytes: int64(len(raw)), PreviewBytes: len(preview), Mark: "pending"}
		p.UploadID = opt.UploadID
		if opt.RevisionID != nil {
			if err := attachReplacement(b, &p, *opt.RevisionID); err != nil {
				return err
			}
		} else if kind == "final" {
			var matches []uuid.UUID
			for _, v := range b.Photos {
				if v.Kind == "proof" && strings.EqualFold(fileStem(v.Filename), fileStem(name)) {
					matches = append(matches, v.BusinessID)
				}
			}
			if len(matches) == 1 {
				p.SourceID = &matches[0]
			}
		}
		b.Photos = append(b.Photos, p)
		b.Task.Version++
		return nil
	})
	if err != nil || savedID != photoID {
		_ = s.files.Delete(context.WithoutCancel(ctx), pk)
		_ = s.files.Delete(context.WithoutCancel(ctx), key)
	}
	return savedID, err
}

func fileStem(name string) string  { return strings.TrimSuffix(name, path.Ext(name)) }
func deliveryHash(v string) string { h := sha256.Sum256([]byte(v)); return hex.EncodeToString(h[:]) }
func containsUUID(ids []uuid.UUID, id uuid.UUID) bool {
	for _, v := range ids {
		if v == id {
			return true
		}
	}
	return false
}
func currentRound(b *store.DeliveryBundle) *model.DeliveryRound {
	for i := range b.Rounds {
		if b.Rounds[i].Number == b.Task.CurrentRound {
			return &b.Rounds[i]
		}
	}
	return nil
}

// Resolve 验证随机令牌和到期状态；访问码使用慢哈希，限流须在调用本函数前执行。
func (s *DeliveryService) Resolve(ctx context.Context, token, code string) (context.Context, uuid.UUID, error) {
	if len(token) != 43 {
		return ctx, uuid.Nil, fault.NotFound()
	}
	raw, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(raw) != 32 {
		return ctx, uuid.Nil, fault.NotFound()
	}
	t, err := s.repository.ResolveDelivery(ctx, deliveryHash(token))
	if err != nil {
		return ctx, uuid.Nil, err
	}
	if t.Status == "paused" || t.Status == "archived" || t.Status == "cancelled" || (t.ExpiresAt != nil && !t.ExpiresAt.After(time.Now())) {
		return ctx, uuid.Nil, fault.NotFound()
	}
	if t.AccessHash != "" {
		// 公开访问码哈希与解码共用有界槽，防止并发耗尽内存。
		select {
		case s.slots <- struct{}{}:
			defer func() { <-s.slots }()
		case <-ctx.Done():
			return ctx, uuid.Nil, ctx.Err()
		}
		ok, err := s.passwords.Verify(code, t.AccessHash)
		if err != nil || !ok {
			return ctx, uuid.Nil, fault.Unauthorized()
		}
	}
	scoped := tenant.WithScope(ctx, tenant.Scope{OrgID: t.OrgID, UserID: t.UserID})
	return store.WithDeliveryGrant(scoped, t), t.BusinessID, nil
}

// AllowPublic 限制单进程每客户端每分钟公开请求；不保存令牌或访问码，避免暴力尝试拖垮哈希计算。
func (s *DeliveryService) AllowPublic(ctx context.Context, client string) (bool, error) {
	limit, err := s.config.DeliveryPublicRate(ctx)
	if err != nil {
		return false, err
	}
	s.rateMu.Lock()
	defer s.rateMu.Unlock()
	now := time.Now()
	if len(s.rates) > 10000 {
		for k, v := range s.rates {
			if now.After(v.Until) {
				delete(s.rates, k)
			}
		}
		if len(s.rates) > 10000 {
			return false, nil
		}
	}
	r := s.rates[client]
	if now.After(r.Until) {
		r = deliveryRate{Until: now.Add(time.Minute)}
	}
	r.Count++
	s.rates[client] = r
	return r.Count <= limit, nil
}

// DeliverySelection 使用轮次和版本防止旧页面覆盖新轮次或多设备修改；仅最终提交检查精确数量。
// Ratings 是客户 1—5 星映射；新客户端用它派生 5 星精修清单，未传时兼容旧版 selected_ids。
type DeliverySelection struct {
	Round       int               `json:"round"`
	Version     int               `json:"version"`
	SelectedIDs []string          `json:"selected_ids"`
	Ratings     map[string]int    `json:"ratings"`
	Notes       map[string]string `json:"notes"`
	Submit      bool              `json:"submit"`
}

// Select 保存客户选择并在提交后锁定；相同已提交请求可幂等返回。
func (s *DeliveryService) Select(ctx context.Context, id uuid.UUID, in DeliverySelection) error {
	return s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		r := currentRound(b)
		if r == nil || r.Number != in.Round {
			return fault.Conflict("选片轮次已变化，请刷新")
		}
		if r.Status == "submitted" || r.Status == "confirmed" {
			candidate := in.SelectedIDs
			if in.Ratings != nil {
				candidate = ratingSelectionIDs(r.PhotoIDs, in.Ratings)
			}
			// 即使精修清单相同，其他星级或备注不同仍是另一份反馈，不能把冲突误报成已保存。
			var notes map[string]string
			if in.Submit && sameIDs(r.SelectedIDs, candidate) && (in.Ratings == nil || maps.Equal(in.Ratings, parseClientRatings(r.ClientRatings))) &&
				json.Unmarshal(r.Notes, &notes) == nil && maps.Equal(notes, in.Notes) {
				return nil
			}
			return fault.Conflict("选片已锁定")
		}
		if b.Task.Status != "active" || b.Task.Stage != "select" || r.Status != "open" {
			return fault.Conflict("当前不能修改选片")
		}
		if r.Deadline != nil && !r.Deadline.After(time.Now()) {
			return fault.Conflict("选片已截止，请联系摄影师")
		}
		if r.Version != in.Version {
			return fault.Conflict("其他设备已更新选片，请刷新")
		}
		allowed := map[string]bool{}
		for _, v := range r.PhotoIDs {
			allowed[v] = true
		}
		ratings := map[string]int{}
		selectedIDs := []string{}
		if in.Ratings != nil {
			// 新客户端以客户星级为准；5 星自动进入精修选片清单。
			for k, v := range in.Ratings {
				if !allowed[k] || v < 1 || v > 5 {
					return fault.InvalidRequest("星级选择包含未发布照片或无效星级")
				}
				ratings[k] = v
			}
			selectedIDs = ratingSelectionIDs(r.PhotoIDs, ratings)
		} else {
			seen := map[string]bool{}
			for _, v := range in.SelectedIDs {
				if !allowed[v] || seen[v] {
					return fault.InvalidRequest("选片包含重复或未发布照片")
				}
				seen[v] = true
				ratings[v] = 5
			}
			selectedIDs = append(selectedIDs, in.SelectedIDs...)
		}
		if r.LimitMode != "unlimited" && len(selectedIDs) > r.SelectionLimit {
			return fault.InvalidRequest("已超过可选张数")
		}
		if in.Submit && r.LimitMode == "exact" && len(selectedIDs) != r.SelectionLimit {
			return fault.InvalidRequest("请选满要求张数后提交")
		}
		if len(in.Notes) > len(allowed)+1 {
			return fault.InvalidRequest("备注数量过多")
		}
		for k, v := range in.Notes {
			if k != "overall" && !allowed[k] {
				return fault.InvalidRequest("备注引用未发布照片")
			}
			if utf8.RuneCountInString(v) > 2000 {
				return fault.InvalidRequest("备注过长")
			}
		}
		notes, err := json.Marshal(in.Notes)
		if err != nil {
			return err
		}
		ratingBytes, err := json.Marshal(ratings)
		if err != nil {
			return err
		}
		r.SelectedIDs = pq.StringArray(selectedIDs)
		if r.SelectedIDs == nil {
			r.SelectedIDs = pq.StringArray{}
		}
		r.ClientRatings = model.JSONB(ratingBytes)
		r.Notes = model.JSONB(notes)
		r.Version++
		if in.Submit {
			now := time.Now()
			r.Status = "submitted"
			r.SubmittedAt = &now
			b.Task.Version++
			b.Events = append(b.Events, model.DeliveryEvent{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: b.Task.UserID, TaskID: id, Action: "selection_submitted", Stage: b.Task.Stage})
		}
		return nil
	})
}

// parseClientRatings 读取客户星级 JSON；空值或损坏数据按没有星级处理。
func parseClientRatings(raw model.JSONB) map[string]int {
	ratings := map[string]int{}
	if len(raw) == 0 {
		return ratings
	}
	if err := json.Unmarshal(raw, &ratings); err != nil {
		return map[string]int{}
	}
	return ratings
}

// ratingSelectionIDs 按发布照片顺序提取客户 5 星照片，作为精修选片清单。
func ratingSelectionIDs(photoIDs []string, ratings map[string]int) []string {
	selected := []string{}
	for _, id := range photoIDs {
		if ratings[id] == 5 {
			selected = append(selected, id)
		}
	}
	return selected
}

func sameIDs(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	m := map[string]int{}
	for _, v := range a {
		m[v]++
	}
	for _, v := range b {
		m[v]--
	}
	for _, v := range m {
		if v != 0 {
			return false
		}
	}
	return true
}

// Receive 记录客户显式收片，不以页面访问或发起下载推断收片完成。
func (s *DeliveryService) Receive(ctx context.Context, id uuid.UUID, batch ...int) error {
	return s.repository.DeliveryTransaction(ctx, id, true, func(b *store.DeliveryBundle) error {
		if b.Task.Stage != "delivered" {
			return fault.Conflict("尚未发布精修")
		}
		// 旧端无批次仅兼容未启用返修的首批交付，旧页面不得代替客户签收重发后的新版本。
		if len(batch) == 0 && (b.Task.LatestBatch != 1 || b.Task.AllowRevision) || len(batch) > 0 && batch[0] != b.Task.LatestBatch {
			return fault.Conflict("交付批次已变化，请刷新后确认收片")
		}
		if pendingRevisions(b) {
			return fault.Conflict("尚有待处理返修")
		}
		if b.Task.Status != "active" && b.Task.Status != "completed" {
			return fault.Conflict("当前不能确认收片")
		}
		if b.Task.ReceivedAt == nil {
			now := time.Now()
			b.Task.ReceivedAt = &now
			b.Task.Version++
			b.Events = append(b.Events, model.DeliveryEvent{BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: b.Task.UserID, TaskID: id, Action: "received", Stage: b.Task.Stage})
		}
		return nil
	})
}

// OpenPhoto 查询单个已授权的资产，原始文件和预览均通过 FileService 再次检查私有归属。
func (s *DeliveryService) OpenPhoto(ctx context.Context, id, photoID uuid.UUID, original, public bool) (io.ReadCloser, int64, string, string, error) {
	photo, err := s.repository.DeliveryPhotoForRead(ctx, id, photoID, original, public)
	if err != nil {
		return nil, 0, "", "", err
	}
	key, name := photo.PreviewKey, "preview.jpg"
	if original {
		key, name = photo.OriginalKey, photo.Filename
	}
	r, n, mime, err := s.files.OpenContext(ctx, key)
	return r, n, mime, name, err
}

// OpenPhotoThumbnail 与预览共用同一份按照片授权的查询，不再打开大图或反复加载整份任务。
func (s *DeliveryService) OpenPhotoThumbnail(ctx context.Context, id, photoID uuid.UUID, public bool) (io.ReadCloser, int64, error) {
	photo, err := s.repository.DeliveryPhotoForRead(ctx, id, photoID, false, public)
	if err != nil {
		return nil, 0, err
	}
	return s.files.OpenThumbnail(ctx, photo.PreviewKey)
}
