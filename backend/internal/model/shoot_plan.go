package model

import (
	"time"

	"github.com/google/uuid"
)

// ProjectShootPlan 是项目的结构化拍摄策划附属数据；正文编辑、AI 分析与客户问卷互不覆盖。
// 问卷、标签和参考图以 JSONB 保存，读取时由服务层按固定结构校验，不能把数据库内容直接当作可信输入。
type ProjectShootPlan struct {
	BaseModel
	UserID    uuid.UUID `gorm:"column:user_id;type:uuid;not null"`
	ProjectID uuid.UUID `gorm:"column:project_id;type:uuid;not null"`
	// Revision 同时保护摄影师编辑与客户问卷提交，任一方写入都会递增。
	Revision      int64  `gorm:"column:revision;type:bigint;not null;default:1"`
	GeneratedBy   string `gorm:"column:generated_by;type:varchar(16);not null;default:''"`
	Questionnaire JSONB  `gorm:"column:questionnaire;type:jsonb;not null"`
	// QuestionnaireStatus 只允许 pending 或 submitted，由服务层维护。
	QuestionnaireStatus      string     `gorm:"column:questionnaire_status;type:varchar(16);not null;default:'pending'"`
	QuestionnaireSubmittedAt *time.Time `gorm:"column:questionnaire_submitted_at;type:timestamptz"`
	// QuestionnaireTokenHash 只保存 SHA-256 摘要，明文令牌仅在创建分享时返回一次。
	QuestionnaireTokenHash string `gorm:"column:questionnaire_token_hash;type:varchar(64);not null;default:''"`
	PlanContent            JSONB  `gorm:"column:plan_content;type:jsonb;not null"`
	Tags                   JSONB  `gorm:"column:tags;type:jsonb;not null"`
	ReferenceImages        JSONB  `gorm:"column:reference_images;type:jsonb;not null"`
}

// TableName 固定拍摄策划表名，与版本化迁移及租户回调保持一致。
func (ProjectShootPlan) TableName() string { return "project_shoot_plans" }

// InspirationMatch 是标签匹配查询的单行结果，只含缩略图所需字段和命中的标签名称。
// 不包含文件路径、storekey 或用户归属，避免匹配结果越权暴露私有资源。
type InspirationMatch struct {
	BusinessID  uuid.UUID `gorm:"column:business_id"`
	ImageKey    string    `gorm:"column:image_key"`
	FileName    string    `gorm:"column:file_name"`
	FileHash    *string   `gorm:"column:file_hash"`
	PeopleCount *int      `gorm:"column:people_count"`
	MatchedTags []string  `gorm:"column:matched_tags;type:text[]"`
}
