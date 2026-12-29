package model

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// ProjectShooting 保存可逐步填写的拍摄信息；空值表示尚未确定，完整后才能同步档期。
// Content 与定位坐标只服务于策划卡片、地点导航，不参与档期完整性和指纹计算，避免旧档期被无关字段触发重建。
type ProjectShooting struct {
	StartAt     *time.Time `json:"start_at" gorm:"column:shoot_start_at;type:timestamptz"`
	EndAt       *time.Time `json:"end_at" gorm:"column:shoot_end_at;type:timestamptz"`
	Location    string     `json:"location" gorm:"column:shoot_location;type:varchar(240);not null;default:''"`
	Person      string     `json:"person" gorm:"column:shoot_person;type:varchar(120);not null;default:''"`
	Kind        string     `json:"kind" gorm:"column:shoot_kind;type:varchar(8);not null;default:''"`
	Content     string     `json:"content" gorm:"column:shoot_content;type:varchar(120);not null;default:''"`
	LocationLat *float64   `json:"location_lat" gorm:"column:shoot_location_lat;type:double precision"`
	LocationLng *float64   `json:"location_lng" gorm:"column:shoot_location_lng;type:double precision"`
}

// Complete 判断能否创建有明确时间、地点和人物的拍摄档期。
func (s ProjectShooting) Complete() bool {
	return s.StartAt != nil && s.EndAt != nil && s.Location != "" && s.Person != "" && s.Kind != ""
}

// scheduleFingerprintFields 固定档期指纹参与字段及顺序，与 000028 迁移前的 JSON 形状保持一致。
// 新增的拍摄内容与定位坐标不属于档期同步数据，不能改变既有项目的指纹并触发无意义同步。
type scheduleFingerprintFields struct {
	StartAt  *time.Time `json:"start_at"`
	EndAt    *time.Time `json:"end_at"`
	Location string     `json:"location"`
	Person   string     `json:"person"`
	Kind     string     `json:"kind"`
}

// Fingerprint 标识上次已处理的拍摄信息，不包含正文，且不作为授权依据。
// UTC 规范化防止同一时刻的不同偏移表示造成重复同步。
func (s ProjectShooting) Fingerprint() string {
	fields := scheduleFingerprintFields{
		StartAt: s.StartAt, EndAt: s.EndAt, Location: s.Location, Person: s.Person, Kind: s.Kind,
	}
	if s.StartAt != nil {
		value := s.StartAt.UTC()
		fields.StartAt = &value
	}
	if s.EndAt != nil {
		value := s.EndAt.UTC()
		fields.EndAt = &value
	}
	data, _ := json.Marshal(fields)
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

// ProjectReview 是完成总结时生成的独立文档；之后的编辑不回写原策划。
type ProjectReview struct {
	BaseModel
	UserID    uuid.UUID `gorm:"column:user_id;type:uuid;not null"`
	ProjectID uuid.UUID `gorm:"column:project_id;type:uuid;not null"`
	Title     string    `gorm:"column:title;type:varchar(600);not null"`
	Content   string    `gorm:"column:content;type:text;not null"`
	Revision  int64     `gorm:"column:revision;type:bigint;not null;default:1"`
}

// TableName 固定总结文档表名，与版本化迁移及租户回调保持一致。
func (ProjectReview) TableName() string { return "project_reviews" }

// ProjectStatusCounts 用于完整搜索结果的分类计数，不受当前分页和所选状态影响。
type ProjectStatusCounts struct {
	Unfinished int64 `json:"unfinished"`
	Executed   int64 `json:"executed"`
	Completed  int64 `json:"completed"`
}

// ProjectShotStatusCounts 是拍摄完成三态的完整搜索结果计数，与旧策划执行状态计数并存以保持接口兼容。
type ProjectShotStatusCounts struct {
	Unfinished int64 `json:"unfinished"`
	InProgress int64 `json:"in_progress"`
	Completed  int64 `json:"completed"`
}
