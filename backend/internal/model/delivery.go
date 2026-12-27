package model

import (
	"github.com/google/uuid"
	"github.com/lib/pq"
	"time"
)

// DeliveryTask 是创建者私有的交付任务；分享摘要、内部备注和归属不直接序列化。
type DeliveryTask struct {
	BaseModel
	// ProjectID 仅创建时关联本人的有效策划；最新发布批次只在发布精修事务中递增。
	ProjectID        *uuid.UUID `json:"project_id,omitempty"`
	AllowRevision    bool       `json:"allow_revision"`
	LatestBatch      int        `json:"latest_batch"`
	UserID           uuid.UUID  `json:"-"`
	Title            string     `json:"title"`
	Customer         string     `json:"customer"`
	Description      string     `json:"description"`
	InternalNote     string     `json:"-"`
	Stage            string     `json:"stage"`
	Status           string     `json:"status"`
	Version          int        `json:"version"`
	LimitMode        string     `json:"limit_mode"`
	SelectionLimit   int        `json:"selection_limit"`
	PublishMinRating int        `json:"publish_min_rating"`
	Deadline         *time.Time `json:"deadline"`
	ExpiresAt        *time.Time `json:"expires_at"`
	AllowOriginal    bool       `json:"allow_original"`
	AllowDownload    bool       `json:"allow_download"`
	ShareHash        *string    `json:"-"`
	AccessHash       string     `json:"-"`
	CurrentRound     int        `json:"current_round"`
	ReceivedAt       *time.Time `json:"received_at"`
}

// TableName 对应交付任务版本化迁移。
func (DeliveryTask) TableName() string { return "delivery_tasks" }

// DeliveryPhoto 将原文件与压缩预览分离，任务关联只使用业务 UUID；发布批次为零代表草稿。
type DeliveryPhoto struct {
	BaseModel
	UserID         uuid.UUID  `json:"-"`
	TaskID         uuid.UUID  `json:"task_id"`
	Kind           string     `json:"kind"`
	Filename       string     `json:"filename"`
	GroupName      string     `json:"group_name"`
	OriginalKey    string     `json:"-"`
	PreviewKey     string     `json:"-"`
	Digest         string     `json:"-"`
	Bytes          int64      `json:"bytes"`
	PreviewBytes   int        `json:"preview_bytes"`
	Mark           string     `json:"-"`
	Rating         int        `json:"rating"`
	SourceID       *uuid.UUID `json:"source_id"`
	PreviousID     *uuid.UUID `json:"previous_id"` // 新成片所替换的精修 UUID，与原底片的 SourceID 独立。
	PurgePending   bool       `json:"-"`           // 已通过清理校验并提交，等待文件服务回收，不再参与发布。
	UploadID       *uuid.UUID `json:"-"`           // 作用域内的上传幂等标识，不用原始文件名判断重试成功。
	PublishedBatch int        `json:"published_batch"`
}

// TableName 对应交付资产表。
func (DeliveryPhoto) TableName() string { return "delivery_photos" }

// DeliveryRevision 保存客户针对某一版已发布精修的反馈。解决前的草稿关联仅摄影师可见。
type DeliveryRevision struct {
	BaseModel
	UserID        uuid.UUID  `json:"-"`
	TaskID        uuid.UUID  `json:"-"`
	PhotoID       uuid.UUID  `json:"photo_id"`
	Batch         int        `json:"-"`
	Note          string     `json:"note"`
	Status        string     `json:"status"`
	Reply         string     `json:"reply"`
	ReplacementID *uuid.UUID `json:"replacement_id"`
}

// TableName 固定交付返修表，避免隐式迁移。
func (DeliveryRevision) TableName() string { return "delivery_revisions" }

// DeliveryPreload 按客户轮次或摄影师任务级保存预下载勾选；与选片草稿独立并发。
type DeliveryPreload struct {
	BaseModel
	UserID      uuid.UUID      `json:"-"`
	TaskID      uuid.UUID      `json:"-"`
	Audience    string         `json:"audience"`
	RoundNumber int            `json:"round_number"`
	Version     int            `json:"version"`
	WantedIDs   pq.StringArray `gorm:"type:uuid[]" json:"wanted_ids"`
	SkippedIDs  pq.StringArray `gorm:"type:uuid[]" json:"skipped_ids"`
}

// TableName 对应预下载清单表。
func (DeliveryPreload) TableName() string { return "delivery_preloads" }

// DeliveryRound 持有当轮发布清单和规则快照，正式提交后不能直接覆盖选择；退回创建新轮次。
type DeliveryRound struct {
	BaseModel
	UserID         uuid.UUID      `json:"-"`
	TaskID         uuid.UUID      `json:"-"`
	Number         int            `json:"number"`
	Version        int            `json:"version"`
	Status         string         `json:"status"`
	PhotoIDs       pq.StringArray `gorm:"type:uuid[]" json:"photo_ids"`
	SelectedIDs    pq.StringArray `gorm:"type:uuid[]" json:"selected_ids"`
	ClientRatings  JSONB          `gorm:"type:jsonb" json:"client_ratings"`
	Notes          JSONB          `gorm:"type:jsonb" json:"notes"`
	LimitMode      string         `json:"limit_mode"`
	SelectionLimit int            `json:"selection_limit"`
	Deadline       *time.Time     `json:"deadline"`
	SubmittedAt    *time.Time     `json:"submitted_at"`
}

// TableName 对应选片轮次表。
func (DeliveryRound) TableName() string { return "delivery_rounds" }

// DeliveryEvent 记录安全的操作分类及原阶段，不记录令牌、访问码和客户内容。
type DeliveryEvent struct {
	BaseModel
	UserID      uuid.UUID `json:"-"`
	TaskID      uuid.UUID `json:"-"`
	Action      string    `json:"action"`
	Stage       string    `json:"stage"`
	TaskVersion int       `json:"-"`
	Notified    bool      `json:"-"`
}

// TableName 对应流转记录表。
func (DeliveryEvent) TableName() string { return "delivery_events" }

// DeliveryExport 是持久化打包任务；照片清单和业务版本冻结，旧版本作业不能发布到新任务状态。
type DeliveryExport struct {
	BaseModel
	UserID      uuid.UUID      `json:"-"`
	TaskID      uuid.UUID      `json:"-"`
	TaskVersion int            `json:"-"`
	Kind        string         `json:"kind"`
	PhotoIDs    pq.StringArray `gorm:"type:uuid[]" json:"-"`
	Status      string         `json:"status"`
	Progress    int            `json:"progress"`
	Total       int            `json:"total"`
	FileKey     string         `json:"-"`
	Bytes       int64          `json:"bytes"`
	ErrorCode   string         `json:"error_code"`
	Attempts    int            `json:"-"`
	Public      bool           `json:"-"`
}

// TableName 固定持久化交付打包作业表。
func (DeliveryExport) TableName() string { return "delivery_exports" }
