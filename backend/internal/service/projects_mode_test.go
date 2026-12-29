package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/model"
)

// projectModeRepository 捕获更新字段，验证旧客户端不会覆盖已有默认模式。
type projectModeRepository struct {
	ProjectRepository
	updates map[string]any
}

func (r *projectModeRepository) UpdateProject(_ context.Context, _, _ uuid.UUID, _ int64, updates map[string]any, _ []uuid.UUID, _ []model.ProjectAttachment) (model.Project, error) {
	r.updates = updates
	return model.Project{DefaultReadOnly: true}, nil
}
func TestProjectDefaultReadOnlyUpdateCompatibility(t *testing.T) {
	for _, tc := range []struct {
		name     string
		value    *bool
		expected any
		present  bool
	}{
		{name: "旧客户端未传字段", present: false},
		{name: "切换阅读模式", value: boolPointer(true), expected: true, present: true},
		{name: "切换编辑模式", value: boolPointer(false), expected: false, present: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &projectModeRepository{}
			service := NewProjectService(repo, nil, 1)
			input := ProjectSave{Title: "策划", CoverEmoji: "封面", DocumentSchemaVersion: 1, Document: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`), Revision: 1, DefaultReadOnly: tc.value}
			view, err := service.Update(context.Background(), uuid.New(), uuid.New(), input)
			if err != nil {
				t.Fatal(err)
			}
			got, ok := repo.updates["default_read_only"]
			if ok != tc.present || (ok && got != tc.expected) {
				t.Fatalf("默认模式更新不符: got=%v present=%v", got, ok)
			}
			if !view.DefaultReadOnly {
				t.Fatal("详情未返回数据库中的默认模式")
			}
		})
	}
}
func boolPointer(value bool) *bool { return &value }

// TestProjectManualSummaryCompatibility 确保旧客户端省略复盘时不会将已保存内容清空。
func TestProjectManualSummaryCompatibility(t *testing.T) {
	for _, tc := range []struct {
		name    string
		summary *string
		present bool
	}{
		{name: "旧客户端省略", present: false},
		{name: "明确清空", summary: summaryStringPointer(""), present: true},
		{name: "填写总结", summary: summaryStringPointer("复盘"), present: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &projectModeRepository{}
			service := NewProjectService(repo, nil, 1)
			input := ProjectSave{Title: "策划", CoverEmoji: "封面", DocumentSchemaVersion: 1, Document: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`), Revision: 1, ManualSummary: tc.summary}
			if _, err := service.Update(context.Background(), uuid.New(), uuid.New(), input); err != nil {
				t.Fatal(err)
			}
			got, exists := repo.updates["manual_summary"]
			if exists != tc.present || (exists && got != *tc.summary) {
				t.Fatalf("总结更新不符: %v %v", got, exists)
			}
		})
	}
}
func summaryStringPointer(value string) *string { return &value }

// projectShootingCompatibilityRepository 模拟旧客户端保存拍摄信息时与现有项目合并。
type projectShootingCompatibilityRepository struct {
	ProjectRepository
	current model.Project
	updates map[string]any
}

func (r *projectShootingCompatibilityRepository) FindProject(context.Context, uuid.UUID, uuid.UUID) (model.Project, error) {
	return r.current, nil
}

func (r *projectShootingCompatibilityRepository) UpdateProject(_ context.Context, _, _ uuid.UUID, _ int64, updates map[string]any, _ []uuid.UUID, _ []model.ProjectAttachment) (model.Project, error) {
	r.updates = updates
	return model.Project{}, nil
}

// TestProjectShootingDetailsCompatibility 覆盖旧客户端保存时保留新字段，以及新客户端可以显式清空。
func TestProjectShootingDetailsCompatibility(t *testing.T) {
	lat, lng := 31.2304, 121.4737
	document := json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)
	for _, tc := range []struct {
		name     string
		version  int
		content  string
		wantKeep bool
	}{
		{name: "旧客户端省略新字段", version: 0, wantKeep: true},
		{name: "新客户端显式清空", version: projectShootingSchemaVersion},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &projectShootingCompatibilityRepository{
				current: model.Project{Shooting: model.ProjectShooting{
					Content: "婚礼", LocationLat: &lat, LocationLng: &lng,
				}},
			}
			service := NewProjectService(repo, nil, 1)
			input := ProjectSave{
				Title: "策划", CoverEmoji: "封面", DocumentSchemaVersion: 1, Document: document, Revision: 1,
				ShootingSchemaVersion: tc.version,
				Shooting: &model.ProjectShooting{
					Location: "江边公园", Person: "新人", Kind: "photo", Content: tc.content,
				},
			}
			if _, err := service.Update(context.Background(), uuid.New(), uuid.New(), input); err != nil {
				t.Fatal(err)
			}
			if repo.updates["shoot_location"] != "江边公园" {
				t.Fatalf("地点更新不符：%v", repo.updates["shoot_location"])
			}
			gotLat, _ := repo.updates["shoot_location_lat"].(*float64)
			if tc.wantKeep {
				if repo.updates["shoot_content"] != "婚礼" || gotLat == nil || *gotLat != lat {
					t.Fatalf("旧客户端保存清空了新字段：content=%v lat=%v", repo.updates["shoot_content"], repo.updates["shoot_location_lat"])
				}
				return
			}
			if repo.updates["shoot_content"] != "" || repo.updates["shoot_location_lat"] != (*float64)(nil) {
				t.Fatalf("新客户端无法清空补充字段：content=%v lat=%v", repo.updates["shoot_content"], repo.updates["shoot_location_lat"])
			}
		})
	}
}
