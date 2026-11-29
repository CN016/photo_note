package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/tenant"
)

const (
	shootPlanMaxTags          = 40
	shootPlanMaxReferences    = 12
	shootPlanMaxCompositions  = 12
	shootPlanMaxTips          = 8
	shootPlanMaxActions       = 10
	shootPlanMaxActionIdeas   = 10
	shootPlanQuestionnaireLen = 2000
	shootPlanTokenMinLength   = 20
	shootPlanTokenMaxLength   = 128
)

// ShootPlanQuestionnaire 是客户问卷的结构化答案；字段为固定枚举或受长度限制的文本。
// people_count 为 0 表示客户未填人数，规则会用人物描述推断。
type ShootPlanQuestionnaire struct {
	People      string   `json:"people"`
	PeopleCount int      `json:"people_count"`
	BabyAge     string   `json:"baby_age"`
	BabyGender  string   `json:"baby_gender"`
	Location    string   `json:"location"`
	Time        string   `json:"time"`
	Styles      []string `json:"styles"`
	Dislikes    string   `json:"dislikes"`
	Focus       []string `json:"focus"`
	Props       string   `json:"props"`
	Notes       string   `json:"notes"`
}

// ShootPlanContent 是结构化拍摄方案；key 固定为 wide/full/medium/close/detail。
type ShootPlanContent struct {
	Summary      string                 `json:"summary"`
	ShotSizes    []ShootPlanShotSize    `json:"shot_sizes"`
	Compositions []ShootPlanComposition `json:"compositions"`
	Lighting     ShootPlanLighting      `json:"lighting"`
	Actions      []ShootPlanAction      `json:"actions"`
}

// ShootPlanShotSize 是单个景别的建议张数和现场说明。
type ShootPlanShotSize struct {
	Key   string `json:"key"`
	Count int    `json:"count"`
	Note  string `json:"note"`
}

// ShootPlanComposition 是一种构图建议及其场景化说明。
type ShootPlanComposition struct {
	Name string `json:"name"`
	Note string `json:"note"`
}

// ShootPlanLighting 是自然光方向、氛围和避坑提示。
type ShootPlanLighting struct {
	Direction string   `json:"direction"`
	Mood      string   `json:"mood"`
	Tips      []string `json:"tips"`
}

// ShootPlanAction 是一组人群对应的互动引导。
type ShootPlanAction struct {
	Group string   `json:"group"`
	Ideas []string `json:"ideas"`
}

// ShootPlanTag 是自动识别或手动新增的标签；tag_id 由服务端按名称解析，客户端传入会被忽略。
type ShootPlanTag struct {
	Name     string     `json:"name"`
	Category string     `json:"category"`
	Source   string     `json:"source"`
	TagID    *uuid.UUID `json:"tag_id,omitempty"`
}

// ShootPlanReference 是保存的参考灵感图；image_key/file_name/file_hash 为读取时补充的展示字段。
type ShootPlanReference struct {
	InspirationID uuid.UUID `json:"inspiration_id"`
	Reason        string    `json:"reason"`
	TagNames      []string  `json:"tag_names"`
	ImageKey      string    `json:"image_key,omitempty"`
	FileName      string    `json:"file_name,omitempty"`
	FileHash      *string   `json:"file_hash,omitempty"`
}

// ShootPlanView 是策划页完整快照；不返回用户 UUID、内部 ID 或令牌摘要。
type ShootPlanView struct {
	BusinessID          uuid.UUID              `json:"business_id"`
	ProjectID           uuid.UUID              `json:"project_id"`
	Title               string                 `json:"title"`
	Shooting            model.ProjectShooting  `json:"shooting"`
	Revision            int64                  `json:"revision"`
	GeneratedBy         string                 `json:"generated_by"`
	AIFallback          bool                   `json:"ai_fallback"`
	Questionnaire       ShootPlanQuestionnaire `json:"questionnaire"`
	QuestionnaireStatus string                 `json:"questionnaire_status"`
	QuestionnaireShared bool                   `json:"questionnaire_shared"`
	SubmittedAt         string                 `json:"questionnaire_submitted_at,omitempty"`
	Plan                ShootPlanContent       `json:"plan"`
	Tags                []ShootPlanTag         `json:"tags"`
	References          []ShootPlanReference   `json:"references"`
	UpdatedAt           string                 `json:"updated_at"`
}

// ShootPlanSaveInput 是摄影师手工保存的完整快照；指针字段省略时保留原值。
type ShootPlanSaveInput struct {
	Revision      int64                   `json:"revision"`
	Questionnaire *ShootPlanQuestionnaire `json:"questionnaire"`
	Plan          *ShootPlanContent       `json:"plan"`
	Tags          *[]ShootPlanTag         `json:"tags"`
	References    *[]ShootPlanReference   `json:"references"`
}

// ShootPlanGenerateInput 指定期望修订号和生成语言；问卷可随生成请求一并保存。
type ShootPlanGenerateInput struct {
	Revision      int64                   `json:"revision"`
	Locale        string                  `json:"locale"`
	Questionnaire *ShootPlanQuestionnaire `json:"questionnaire"`
}

// ShootPlanMatchInput 只在用户点击重新匹配时使用，不修改已保存参考图。
type ShootPlanMatchInput struct {
	Tags        []ShootPlanTag `json:"tags"`
	PeopleCount int            `json:"people_count"`
	Locale      string         `json:"locale"`
}

// ShootPlanShareInput 使用修订号保护分享开关，避免覆盖期间产生的策划编辑。
type ShootPlanShareInput struct {
	Revision int64 `json:"revision"`
}

// ShootPlanShareResult 只在创建分享时返回一次性明文令牌和客户端路由；Revision 帮助客户端继续保存。
type ShootPlanShareResult struct {
	Token    string `json:"token"`
	Path     string `json:"path"`
	Revision int64  `json:"revision"`
}

// PublicShootPlanQuestionnaireView 是客户公开页可见的最小字段，不含策划正文、参考图和用户资料。
type PublicShootPlanQuestionnaireView struct {
	Title         string                 `json:"title"`
	Shooting      model.ProjectShooting  `json:"shooting"`
	Questionnaire ShootPlanQuestionnaire `json:"questionnaire"`
	Submitted     bool                   `json:"submitted"`
	SubmittedAt   string                 `json:"questionnaire_submitted_at,omitempty"`
}

// authorizeShootPlan 校验可信会话、用户一致性和项目归属，禁止继承系统扫描权限。
func (s *ProjectWorkflowService) authorizeShootPlan(ctx context.Context, user, project uuid.UUID) (model.Project, error) {
	scope, err := tenant.Require(ctx)
	if err != nil {
		return model.Project{}, err
	}
	if scope.UserID != user || tenant.IsSystem(ctx) {
		return model.Project{}, fault.NotFound()
	}
	return s.repository.FindProject(ctx, user, project)
}

// GetShootPlan 读取项目附属策划；尚未生成时返回空视图，页面据此显示生成入口。
func (s *ProjectWorkflowService) GetShootPlan(ctx context.Context, user, project uuid.UUID) (ShootPlanView, error) {
	source, err := s.authorizeShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanView{}, err
	}
	item, err := s.repository.FindProjectShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanView{}, err
	}
	if item == nil {
		return emptyShootPlanView(source), nil
	}
	return s.shootPlanView(ctx, user, source, *item)
}

// emptyShootPlanView 返回等同于“尚未生成”的空结构，避免客户端为缺失记录单独分支。
func emptyShootPlanView(project model.Project) ShootPlanView {
	return ShootPlanView{
		ProjectID: project.BusinessID, Title: project.Title, Shooting: project.Shooting,
		QuestionnaireStatus: "pending", Plan: ShootPlanContent{ShotSizes: []ShootPlanShotSize{}, Compositions: []ShootPlanComposition{}, Actions: []ShootPlanAction{}}, Tags: []ShootPlanTag{}, References: []ShootPlanReference{},
	}
}

// shootPlanView 解码数据库 JSON，并按当前用户过滤已删除的参考图。
func (s *ProjectWorkflowService) shootPlanView(ctx context.Context, user uuid.UUID, project model.Project, item model.ProjectShootPlan) (ShootPlanView, error) {
	questionnaire, err := decodeShootPlanQuestionnaire(item.Questionnaire)
	if err != nil {
		return ShootPlanView{}, fault.Internal(errors.New("拍摄策划问卷数据无效"))
	}
	plan, err := decodeShootPlanContent(item.PlanContent)
	if err != nil {
		return ShootPlanView{}, fault.Internal(errors.New("拍摄策划内容数据无效"))
	}
	tags, err := decodeShootPlanTags(item.Tags)
	if err != nil {
		return ShootPlanView{}, fault.Internal(errors.New("拍摄策划标签数据无效"))
	}
	references, err := decodeShootPlanReferences(item.ReferenceImages)
	if err != nil {
		return ShootPlanView{}, fault.Internal(errors.New("拍摄策划参考图数据无效"))
	}
	references, err = s.enrichShootPlanReferences(ctx, user, references)
	if err != nil {
		return ShootPlanView{}, err
	}
	view := ShootPlanView{
		BusinessID: item.BusinessID, ProjectID: project.BusinessID, Title: project.Title, Shooting: project.Shooting,
		Revision: item.Revision, GeneratedBy: item.GeneratedBy, Questionnaire: questionnaire,
		QuestionnaireStatus: item.QuestionnaireStatus, QuestionnaireShared: item.QuestionnaireTokenHash != "",
		Plan: plan, Tags: tags, References: references, UpdatedAt: item.UpdatedAt.UTC().Format(time.RFC3339),
	}
	if item.QuestionnaireSubmittedAt != nil {
		view.SubmittedAt = item.QuestionnaireSubmittedAt.UTC().Format(time.RFC3339)
	}
	return view, nil
}

// SaveShootPlan 保存摄影师编辑的问卷、策划、标签和参考图；修订号不一致时拒绝覆盖。
// 标签按名称复用或创建用户标签，参考图必须仍属于当前用户，避免保存后立即失效。
func (s *ProjectWorkflowService) SaveShootPlan(ctx context.Context, user, project uuid.UUID, input ShootPlanSaveInput) (ShootPlanView, error) {
	source, err := s.authorizeShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanView{}, err
	}
	existing, err := s.repository.FindProjectShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanView{}, err
	}
	expected := int64(0)
	if existing != nil {
		expected = existing.Revision
	}
	if input.Revision != expected {
		return ShootPlanView{}, fault.Conflict("拍摄策划已更新，请重新加载")
	}
	item, err := s.mergeShootPlanInput(ctx, user, project, existing)
	if err != nil {
		return ShootPlanView{}, err
	}
	item.Revision = expected
	questionnaire := item.Questionnaire
	if input.Questionnaire != nil {
		value := *input.Questionnaire
		if err := normalizeShootPlanQuestionnaire(&value); err != nil {
			return ShootPlanView{}, err
		}
		if questionnaire, err = json.Marshal(value); err != nil {
			return ShootPlanView{}, fault.InvalidField("questionnaire", "问卷内容无效")
		}
		item.Questionnaire = questionnaire
	}
	if input.Plan != nil {
		value := *input.Plan
		if err := validateShootPlanContent(&value, true); err != nil {
			return ShootPlanView{}, err
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			return ShootPlanView{}, fault.InvalidField("plan", "策划内容无效")
		}
		item.PlanContent = encoded
	}
	if input.Tags != nil {
		tags, err := s.ensureShootPlanTags(ctx, user, *input.Tags)
		if err != nil {
			return ShootPlanView{}, err
		}
		encoded, err := json.Marshal(tags)
		if err != nil {
			return ShootPlanView{}, fault.InvalidField("tags", "标签内容无效")
		}
		item.Tags = encoded
	}
	if input.References != nil {
		references, err := s.validateShootPlanReferences(ctx, user, *input.References)
		if err != nil {
			return ShootPlanView{}, err
		}
		encoded, err := json.Marshal(references)
		if err != nil {
			return ShootPlanView{}, fault.InvalidField("references", "参考图内容无效")
		}
		item.ReferenceImages = encoded
	}
	saved, err := s.repository.SaveProjectShootPlan(ctx, user, project, *item)
	if err != nil {
		return ShootPlanView{}, err
	}
	view, err := s.shootPlanView(ctx, user, source, saved)
	if err != nil {
		return ShootPlanView{}, err
	}
	return view, nil
}

// mergeShootPlanInput 以现有记录为基线构造待保存模型；不存在的记录返回空 Revision 由 store 创建。
func (s *ProjectWorkflowService) mergeShootPlanInput(_ context.Context, user, project uuid.UUID, existing *model.ProjectShootPlan) (*model.ProjectShootPlan, error) {
	item := &model.ProjectShootPlan{UserID: user, ProjectID: project, Questionnaire: model.JSONB(`{}`), PlanContent: model.JSONB(`{}`), Tags: model.JSONB(`[]`), ReferenceImages: model.JSONB(`[]`), QuestionnaireStatus: "pending"}
	if existing == nil {
		return item, nil
	}
	copy := *existing
	copy.UserID, copy.ProjectID = user, project
	return &copy, nil
}

// ensureShootPlanTags 校验名称和分类，按名称复用或创建标签，并写回服务端解析的标签 UUID。
// 客户端传入的 tag_id 不可信，始终以数据库当前用户标签为准。
func (s *ProjectWorkflowService) ensureShootPlanTags(ctx context.Context, user uuid.UUID, input []ShootPlanTag) ([]ShootPlanTag, error) {
	tags, err := normalizeShootPlanTags(input)
	if err != nil {
		return nil, err
	}
	if len(tags) == 0 {
		return []ShootPlanTag{}, nil
	}
	names := make([]string, 0, len(tags))
	for _, tag := range tags {
		names = append(names, tag.Name)
	}
	stored, err := s.repository.EnsureUserTags(ctx, user, names)
	if err != nil {
		return nil, err
	}
	byName := make(map[string]uuid.UUID, len(stored))
	for _, tag := range stored {
		byName[tag.Content] = tag.BusinessID
	}
	for index := range tags {
		if id, exists := byName[tags[index].Name]; exists {
			value := id
			tags[index].TagID = &value
		}
	}
	return tags, nil
}

// normalizeShootPlanTags 去首尾空格、按名称去重并限制数量；分类和来源不在枚举内时拒绝保存。
func normalizeShootPlanTags(input []ShootPlanTag) ([]ShootPlanTag, error) {
	result := make([]ShootPlanTag, 0, len(input))
	seen := make(map[string]struct{}, len(input))
	for _, tag := range input {
		tag.Name = strings.TrimSpace(tag.Name)
		if tag.Name == "" {
			continue
		}
		if utf8.RuneCountInString(tag.Name) > 64 {
			return nil, fault.InvalidField("tags", "每个标签名最多 64 个字符")
		}
		switch tag.Category {
		case "scene", "people", "shot", "style", "light", "prop":
		default:
			return nil, fault.InvalidField("tags", "标签分类无效")
		}
		if tag.Source != "ai" && tag.Source != "manual" {
			tag.Source = "manual"
		}
		if _, exists := seen[tag.Name]; exists {
			continue
		}
		seen[tag.Name] = struct{}{}
		tag.TagID = nil
		result = append(result, tag)
		if len(result) == shootPlanMaxTags {
			break
		}
	}
	return result, nil
}

// validateShootPlanReferences 限制参考图数量、去重并校验归属，同时补充缩略图所需字段。
func (s *ProjectWorkflowService) validateShootPlanReferences(ctx context.Context, user uuid.UUID, input []ShootPlanReference) ([]ShootPlanReference, error) {
	if len(input) > shootPlanMaxReferences {
		return nil, fault.InvalidField("references", fmt.Sprintf("参考图最多 %d 张", shootPlanMaxReferences))
	}
	seen := make(map[uuid.UUID]struct{}, len(input))
	ids := make([]uuid.UUID, 0, len(input))
	for _, reference := range input {
		if reference.InspirationID == uuid.Nil {
			return nil, fault.InvalidField("references", "参考图标识无效")
		}
		if _, exists := seen[reference.InspirationID]; exists {
			continue
		}
		seen[reference.InspirationID] = struct{}{}
		ids = append(ids, reference.InspirationID)
	}
	previews, err := s.repository.FindInspirationPreviews(ctx, user, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[uuid.UUID]model.InspirationPreview, len(previews))
	for _, preview := range previews {
		byID[preview.BusinessID] = preview
	}
	if len(byID) != len(ids) {
		return nil, fault.InvalidField("references", "参考灵感图不存在或无权访问")
	}
	result := make([]ShootPlanReference, 0, len(ids))
	for _, id := range ids {
		reference := ShootPlanReference{InspirationID: id}
		for _, source := range input {
			if source.InspirationID == id {
				reference.Reason = strings.TrimSpace(source.Reason)
				for _, name := range source.TagNames {
					name = strings.TrimSpace(name)
					if name != "" && utf8.RuneCountInString(name) <= 64 && len(reference.TagNames) < 10 {
						reference.TagNames = append(reference.TagNames, name)
					}
				}
				break
			}
		}
		if utf8.RuneCountInString(reference.Reason) > 300 {
			return nil, fault.InvalidField("references", "参考图说明最多 300 个字符")
		}
		preview := byID[id]
		reference.ImageKey, reference.FileName, reference.FileHash = preview.ImageKey, preview.FileName, preview.FileHash
		result = append(result, reference)
	}
	return result, nil
}

// enrichShootPlanReferences 只保留仍然存在且属于当前用户的参考图，避免删除后的失效卡片。
func (s *ProjectWorkflowService) enrichShootPlanReferences(ctx context.Context, user uuid.UUID, references []ShootPlanReference) ([]ShootPlanReference, error) {
	if len(references) == 0 {
		return []ShootPlanReference{}, nil
	}
	ids := make([]uuid.UUID, 0, len(references))
	for _, reference := range references {
		ids = append(ids, reference.InspirationID)
	}
	previews, err := s.repository.FindInspirationPreviews(ctx, user, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[uuid.UUID]model.InspirationPreview, len(previews))
	for _, preview := range previews {
		byID[preview.BusinessID] = preview
	}
	result := make([]ShootPlanReference, 0, len(references))
	for _, reference := range references {
		preview, exists := byID[reference.InspirationID]
		if !exists {
			continue
		}
		reference.ImageKey, reference.FileName, reference.FileHash = preview.ImageKey, preview.FileName, preview.FileHash
		result = append(result, reference)
	}
	return result, nil
}

// RefreshShootPlanReferences 按当前标签和人数重新计算参考图，不保存结果，由页面确认后统一保存。
func (s *ProjectWorkflowService) RefreshShootPlanReferences(ctx context.Context, user, project uuid.UUID, input ShootPlanMatchInput) ([]ShootPlanReference, error) {
	if _, err := s.authorizeShootPlan(ctx, user, project); err != nil {
		return nil, err
	}
	tags, err := normalizeShootPlanTags(input.Tags)
	if err != nil {
		return nil, err
	}
	locale := input.Locale
	if locale != "zh-CN" && locale != "en-US" {
		locale = "zh-CN"
	}
	// 重新匹配沿用已保存问卷中的“不喜欢”，避免把客户明确排除的风格推回来。
	planItem, err := s.repository.FindProjectShootPlan(ctx, user, project)
	if err != nil {
		return nil, err
	}
	disliked := []string{}
	if planItem != nil {
		if questionnaire, decodeErr := decodeShootPlanQuestionnaire(planItem.Questionnaire); decodeErr == nil {
			disliked = shootPlanDislikedTags(questionnaire)
		}
	}
	return s.matchShootPlanReferences(ctx, user, tags, input.PeopleCount, locale, disliked)
}

// matchShootPlanReferences 调用按标签命中数的匹配查询，再按分类权重和命中数量排序。
// 查询本身已在服务端限定 orgid/user_id，返回结果不含私有磁盘路径。
// disliked 命中时排除该参考图；全部被排除且有人数时回退到人数接近的历史参考。
func (s *ProjectWorkflowService) matchShootPlanReferences(ctx context.Context, user uuid.UUID, tags []ShootPlanTag, peopleCount int, locale string, disliked []string) ([]ShootPlanReference, error) {
	names := make([]string, 0, len(tags))
	categoryByName := make(map[string]string, len(tags))
	for _, tag := range tags {
		names = append(names, tag.Name)
		categoryByName[tag.Name] = tag.Category
	}
	matches, err := s.repository.MatchInspirationsByTags(ctx, user, names, peopleCount, shootPlanMaxReferences)
	if err != nil {
		return nil, err
	}
	if len(disliked) > 0 {
		excluded := make(map[string]struct{}, len(disliked))
		for _, name := range disliked {
			excluded[name] = struct{}{}
		}
		filtered := make([]model.InspirationMatch, 0, len(matches))
		for _, match := range matches {
			blocked := false
			for _, name := range match.MatchedTags {
				if _, exists := excluded[name]; exists {
					blocked = true
					break
				}
			}
			if !blocked {
				filtered = append(filtered, match)
			}
		}
		if len(filtered) == 0 && peopleCount > 0 {
			matches, err = s.repository.MatchInspirationsByTags(ctx, user, nil, peopleCount, shootPlanMaxReferences)
			if err != nil {
				return nil, err
			}
			filtered = matches
		}
		matches = filtered
	}
	type scored struct {
		match model.InspirationMatch
		score int
	}
	ranked := make([]scored, 0, len(matches))
	for _, match := range matches {
		score := 0
		for _, name := range match.MatchedTags {
			score += shootPlanTagWeight(categoryByName[name])
		}
		ranked = append(ranked, scored{match: match, score: score})
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].score != ranked[j].score {
			return ranked[i].score > ranked[j].score
		}
		return len(ranked[i].match.MatchedTags) > len(ranked[j].match.MatchedTags)
	})
	if len(ranked) > shootPlanMaxReferences {
		ranked = ranked[:shootPlanMaxReferences]
	}
	result := make([]ShootPlanReference, 0, len(ranked))
	for _, item := range ranked {
		result = append(result, ShootPlanReference{
			InspirationID: item.match.BusinessID,
			Reason:        shootPlanReferenceReason(locale, item.match.MatchedTags, len(item.match.MatchedTags) == 0),
			TagNames:      item.match.MatchedTags,
			ImageKey:      item.match.ImageKey,
			FileName:      item.match.FileName,
			FileHash:      item.match.FileHash,
		})
	}
	return result, nil
}

// CreateShootPlanQuestionnaireShare 生成一次性返回的公开问卷地址；数据库只保存摘要并轮换旧令牌。
func (s *ProjectWorkflowService) CreateShootPlanQuestionnaireShare(ctx context.Context, user, project uuid.UUID, input ShootPlanShareInput) (ShootPlanShareResult, error) {
	source, err := s.authorizeShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanShareResult{}, err
	}
	existing, err := s.repository.FindProjectShootPlan(ctx, user, project)
	if err != nil {
		return ShootPlanShareResult{}, err
	}
	expected := int64(0)
	if existing != nil {
		expected = existing.Revision
	}
	if input.Revision != expected {
		return ShootPlanShareResult{}, fault.Conflict("拍摄策划已更新，请重新加载")
	}
	item, err := s.mergeShootPlanInput(ctx, user, project, existing)
	if err != nil {
		return ShootPlanShareResult{}, err
	}
	buffer := make([]byte, 32)
	if _, err := rand.Read(buffer); err != nil {
		return ShootPlanShareResult{}, fault.Internal(errors.New("问卷令牌生成失败"))
	}
	token := base64.RawURLEncoding.EncodeToString(buffer)
	sum := sha256.Sum256([]byte(token))
	item.Revision = expected
	item.QuestionnaireTokenHash = hex.EncodeToString(sum[:])
	saved, err := s.repository.SaveProjectShootPlan(ctx, user, project, *item)
	if err != nil {
		return ShootPlanShareResult{}, err
	}
	_ = source
	return ShootPlanShareResult{Token: token, Path: "/q/" + token, Revision: saved.Revision}, nil
}

// RevokeShootPlanQuestionnaireShare 立即清除令牌摘要，已发出的链接随后统一返回 404。
// 返回撤销后的修订号，客户端可继续自动保存而不会被自己的分享操作判为过期。
func (s *ProjectWorkflowService) RevokeShootPlanQuestionnaireShare(ctx context.Context, user, project uuid.UUID, input ShootPlanShareInput) (int64, error) {
	if _, err := s.authorizeShootPlan(ctx, user, project); err != nil {
		return 0, err
	}
	existing, err := s.repository.FindProjectShootPlan(ctx, user, project)
	if err != nil {
		return 0, err
	}
	if existing == nil {
		if input.Revision == 0 {
			return 0, nil
		}
		return 0, fault.Conflict("拍摄策划已更新，请重新加载")
	}
	if input.Revision != existing.Revision {
		return 0, fault.Conflict("拍摄策划已更新，请重新加载")
	}
	item, err := s.mergeShootPlanInput(ctx, user, project, existing)
	if err != nil {
		return 0, err
	}
	item.QuestionnaireTokenHash = ""
	saved, err := s.repository.SaveProjectShootPlan(ctx, user, project, *item)
	if err != nil {
		return 0, err
	}
	return saved.Revision, nil
}

// PublicShootPlanQuestionnaire 通过摘要令牌定位问卷并返回最小字段；令牌无效与不存在统一 404。
func (s *ProjectWorkflowService) PublicShootPlanQuestionnaire(ctx context.Context, token string) (PublicShootPlanQuestionnaireView, error) {
	token = strings.TrimSpace(token)
	if utf8.RuneCountInString(token) < shootPlanTokenMinLength || utf8.RuneCountInString(token) > shootPlanTokenMaxLength {
		return PublicShootPlanQuestionnaireView{}, fault.NotFound()
	}
	sum := sha256.Sum256([]byte(token))
	plan, project, err := s.repository.FindPublicShootPlanQuestionnaire(ctx, hex.EncodeToString(sum[:]))
	if err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	return publicShootPlanQuestionnaireView(plan, project), nil
}

// SubmitPublicShootPlanQuestionnaire 保存客户答案并立即计算规则标签和参考图，供摄影师打开页面时直接查看。
// 不自动调用外部 AI：问卷令牌可能被多次提交，生成成本应由摄影师主动触发。
func (s *ProjectWorkflowService) SubmitPublicShootPlanQuestionnaire(ctx context.Context, token string, questionnaire ShootPlanQuestionnaire) (PublicShootPlanQuestionnaireView, error) {
	token = strings.TrimSpace(token)
	if utf8.RuneCountInString(token) < shootPlanTokenMinLength || utf8.RuneCountInString(token) > shootPlanTokenMaxLength {
		return PublicShootPlanQuestionnaireView{}, fault.NotFound()
	}
	if err := normalizeShootPlanQuestionnaire(&questionnaire); err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	sum := sha256.Sum256([]byte(token))
	plan, project, err := s.repository.FindPublicShootPlanQuestionnaire(ctx, hex.EncodeToString(sum[:]))
	if err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	// 公开请求只拥有该问卷记录的租户范围，不能借此读取同一用户的其他资源。
	ctx = tenant.WithScope(ctx, tenant.Scope{OrgID: plan.OrgID, UserID: plan.UserID})
	location := strings.TrimSpace(questionnaire.Location)
	if location == "" {
		location = project.Shooting.Location
	}
	people := detectShootPlanPeople(project, questionnaire)
	scene := detectShootPlanScene(location)
	light := detectShootPlanLight(project, questionnaire, "zh-CN")
	tags := detectShootPlanTags(project, questionnaire, people, scene, light)
	storedTags, err := s.ensureShootPlanTags(ctx, plan.UserID, tags)
	if err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	references, err := s.matchShootPlanReferences(ctx, plan.UserID, storedTags, people.Count, "zh-CN", shootPlanDislikedTags(questionnaire))
	if err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	tagsJSON, _ := json.Marshal(storedTags)
	referencesJSON, _ := json.Marshal(references)
	questionnaireJSON, _ := json.Marshal(questionnaire)
	updated, err := s.repository.SubmitPublicShootPlanQuestionnaire(ctx, plan.BusinessID, questionnaireJSON, tagsJSON, referencesJSON, shootPlanNow())
	if err != nil {
		return PublicShootPlanQuestionnaireView{}, err
	}
	return publicShootPlanQuestionnaireView(updated, project), nil
}

// publicShootPlanQuestionnaireView 只组装公开页字段，提交后问卷和状态来自持久化结果。
func publicShootPlanQuestionnaireView(plan model.ProjectShootPlan, project model.Project) PublicShootPlanQuestionnaireView {
	questionnaire, err := decodeShootPlanQuestionnaire(plan.Questionnaire)
	if err != nil {
		questionnaire = ShootPlanQuestionnaire{}
	}
	view := PublicShootPlanQuestionnaireView{
		Title: project.Title, Shooting: project.Shooting, Questionnaire: questionnaire,
		Submitted: plan.QuestionnaireStatus == "submitted",
	}
	if plan.QuestionnaireSubmittedAt != nil {
		view.SubmittedAt = plan.QuestionnaireSubmittedAt.UTC().Format(time.RFC3339)
	}
	return view
}

// validateShootPlanContent 校验摄影师保存的策划快照；strict 为 true 时拒绝超长和非法值。
// 生成结果在合并阶段会先裁剪，因此同一函数也用于最终结构完整性检查。
func validateShootPlanContent(content *ShootPlanContent, strict bool) error {
	if content == nil {
		return fault.InvalidField("plan", "策划内容不能为空")
	}
	content.Summary = strings.TrimSpace(content.Summary)
	if utf8.RuneCountInString(content.Summary) > shootPlanQuestionnaireLen {
		return fault.InvalidField("plan.summary", "策划概述最多 2000 个字符")
	}
	if len(content.ShotSizes) > 5 {
		return fault.InvalidField("plan.shot_sizes", "景别规划不能超过 5 项")
	}
	keys := map[string]bool{"wide": true, "full": true, "medium": true, "close": true, "detail": true}
	for index := range content.ShotSizes {
		item := &content.ShotSizes[index]
		if !keys[item.Key] {
			return fault.InvalidField("plan.shot_sizes", "景别类型无效")
		}
		item.Note = strings.TrimSpace(item.Note)
		if item.Count < 0 || item.Count > 200 {
			return fault.InvalidField("plan.shot_sizes", "单个景别张数必须为 0 至 200")
		}
		if utf8.RuneCountInString(item.Note) > 300 {
			return fault.InvalidField("plan.shot_sizes", "景别说明最多 300 个字符")
		}
	}
	if len(content.Compositions) > shootPlanMaxCompositions {
		return fault.InvalidField("plan.compositions", fmt.Sprintf("构图参考最多 %d 项", shootPlanMaxCompositions))
	}
	for index := range content.Compositions {
		item := &content.Compositions[index]
		item.Name, item.Note = strings.TrimSpace(item.Name), strings.TrimSpace(item.Note)
		if item.Name == "" || utf8.RuneCountInString(item.Name) > 64 {
			return fault.InvalidField("plan.compositions", "构图名称必须为 1 至 64 个字符")
		}
		if utf8.RuneCountInString(item.Note) > 300 {
			return fault.InvalidField("plan.compositions", "构图说明最多 300 个字符")
		}
	}
	content.Lighting.Direction = strings.TrimSpace(content.Lighting.Direction)
	content.Lighting.Mood = strings.TrimSpace(content.Lighting.Mood)
	if utf8.RuneCountInString(content.Lighting.Direction) > 120 || utf8.RuneCountInString(content.Lighting.Mood) > 120 {
		return fault.InvalidField("plan.lighting", "光线方向和氛围说明最多 120 个字符")
	}
	if len(content.Lighting.Tips) > shootPlanMaxTips {
		return fault.InvalidField("plan.lighting", fmt.Sprintf("光线提示最多 %d 条", shootPlanMaxTips))
	}
	for index := range content.Lighting.Tips {
		content.Lighting.Tips[index] = strings.TrimSpace(content.Lighting.Tips[index])
		if utf8.RuneCountInString(content.Lighting.Tips[index]) > 300 {
			return fault.InvalidField("plan.lighting", "单条光线提示最多 300 个字符")
		}
	}
	if len(content.Actions) > shootPlanMaxActions {
		return fault.InvalidField("plan.actions", fmt.Sprintf("动作参考最多 %d 组", shootPlanMaxActions))
	}
	for index := range content.Actions {
		item := &content.Actions[index]
		item.Group = strings.TrimSpace(item.Group)
		if item.Group == "" || utf8.RuneCountInString(item.Group) > 64 {
			return fault.InvalidField("plan.actions", "动作分组名称必须为 1 至 64 个字符")
		}
		if len(item.Ideas) > shootPlanMaxActionIdeas {
			return fault.InvalidField("plan.actions", fmt.Sprintf("每组动作最多 %d 条", shootPlanMaxActionIdeas))
		}
		for ideaIndex := range item.Ideas {
			item.Ideas[ideaIndex] = strings.TrimSpace(item.Ideas[ideaIndex])
			if utf8.RuneCountInString(item.Ideas[ideaIndex]) > 300 {
				return fault.InvalidField("plan.actions", "单条动作引导最多 300 个字符")
			}
		}
	}
	_ = strict
	return nil
}

// normalizeShootPlanQuestionnaire 统一去空格、枚举和长度校验；选项外的风格和重点记录直接拒绝。
func normalizeShootPlanQuestionnaire(value *ShootPlanQuestionnaire) error {
	value.People = strings.TrimSpace(value.People)
	value.BabyAge = strings.TrimSpace(value.BabyAge)
	value.Location = strings.TrimSpace(value.Location)
	value.Time = strings.TrimSpace(value.Time)
	value.Dislikes = strings.TrimSpace(value.Dislikes)
	value.Props = strings.TrimSpace(value.Props)
	value.Notes = strings.TrimSpace(value.Notes)
	if utf8.RuneCountInString(value.People) > 200 || utf8.RuneCountInString(value.BabyAge) > 32 || utf8.RuneCountInString(value.Location) > 240 || utf8.RuneCountInString(value.Time) > 120 || utf8.RuneCountInString(value.Dislikes) > 1000 || utf8.RuneCountInString(value.Props) > 240 || utf8.RuneCountInString(value.Notes) > 2000 {
		return fault.InvalidField("questionnaire", "问卷文本超出长度限制")
	}
	if value.PeopleCount < 0 || value.PeopleCount > 30 {
		return fault.InvalidField("questionnaire.people_count", "拍摄人数必须为 0 至 30")
	}
	if value.BabyGender != "" && value.BabyGender != "boy" && value.BabyGender != "girl" {
		return fault.InvalidField("questionnaire.baby_gender", "宝宝性别选项无效")
	}
	styles := make([]string, 0, len(value.Styles))
	seenStyles := make(map[string]struct{}, len(value.Styles))
	for _, style := range value.Styles {
		if _, exists := shootPlanStyleLabels[style]; !exists {
			return fault.InvalidField("questionnaire.styles", "喜欢的风格选项无效")
		}
		if _, exists := seenStyles[style]; exists {
			continue
		}
		seenStyles[style] = struct{}{}
		styles = append(styles, style)
	}
	value.Styles = styles
	focus := make([]string, 0, len(value.Focus))
	seenFocus := make(map[string]struct{}, len(value.Focus))
	for _, item := range value.Focus {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if utf8.RuneCountInString(item) > 40 {
			return fault.InvalidField("questionnaire.focus", "重点记录每项最多 40 个字符")
		}
		if _, exists := seenFocus[item]; exists {
			continue
		}
		seenFocus[item] = struct{}{}
		focus = append(focus, item)
		if len(focus) == 10 {
			break
		}
	}
	value.Focus = focus
	return nil
}

// shootPlanStyleLabels 是问卷风格枚举的唯一来源，前后端选项必须保持同一组值。
var shootPlanStyleLabels = map[string]string{
	"documentary": "纪实", "fresh": "清新", "atmospheric": "氛围感", "ancient": "古风", "relaxed": "松弛自然", "film": "胶片感",
}

// decodeShootPlanQuestionnaire 把数据库 JSON 解码为固定结构；空值返回空问卷。
func decodeShootPlanQuestionnaire(raw model.JSONB) (ShootPlanQuestionnaire, error) {
	var value ShootPlanQuestionnaire
	if len(raw) == 0 || string(raw) == "null" {
		return value, nil
	}
	if err := json.Unmarshal(raw, &value); err != nil {
		return ShootPlanQuestionnaire{}, err
	}
	return value, nil
}

// decodeShootPlanContent 把数据库 JSON 解码为策划结构；空值返回带空数组的零值。
func decodeShootPlanContent(raw model.JSONB) (ShootPlanContent, error) {
	value := ShootPlanContent{ShotSizes: []ShootPlanShotSize{}, Compositions: []ShootPlanComposition{}, Actions: []ShootPlanAction{}}
	if len(raw) == 0 || string(raw) == "null" || string(raw) == "{}" {
		return value, nil
	}
	if err := json.Unmarshal(raw, &value); err != nil {
		return ShootPlanContent{}, err
	}
	if value.ShotSizes == nil {
		value.ShotSizes = []ShootPlanShotSize{}
	}
	if value.Compositions == nil {
		value.Compositions = []ShootPlanComposition{}
	}
	if value.Actions == nil {
		value.Actions = []ShootPlanAction{}
	}
	return value, nil
}

// decodeShootPlanTags 解码标签数组，空值返回空数组而不是 nil，方便前端直接渲染。
func decodeShootPlanTags(raw model.JSONB) ([]ShootPlanTag, error) {
	result := []ShootPlanTag{}
	if len(raw) == 0 || string(raw) == "null" {
		return result, nil
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	return result, nil
}

// decodeShootPlanReferences 解码参考图数组，空值返回空数组。
func decodeShootPlanReferences(raw model.JSONB) ([]ShootPlanReference, error) {
	result := []ShootPlanReference{}
	if len(raw) == 0 || string(raw) == "null" {
		return result, nil
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	return result, nil
}
