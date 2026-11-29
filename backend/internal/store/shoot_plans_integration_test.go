package store_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/lib/pq"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/store"
	"github.com/photo-nini/backend/internal/tenant"
)

// TestProjectShootPlanPostgres 覆盖拍摄策划真实读写、修订号冲突、跨用户隔离、标签匹配和公开问卷令牌。
func TestProjectShootPlanPostgres(t *testing.T) {
	db := workflowTestDB(t)
	if err := store.RegisterTenantCallbacks(db); err != nil {
		t.Fatal(err)
	}
	repo := store.NewPostgresStore(db)
	user, other := uuid.New(), uuid.New()
	ctx := tenant.Personal(context.Background(), user)
	project := model.Project{
		BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: user,
		Title: "海边家庭纪实", CoverEmoji: "cover", Document: model.JSONB(`{"type":"doc","content":[{"type":"paragraph"}]}`), Revision: 1,
		Shooting: model.ProjectShooting{Location: "海边", Person: "一家人", Kind: "photo"},
	}
	if err := db.WithContext(ctx).Create(&project).Error; err != nil {
		t.Fatalf("创建项目失败: %v", err)
	}
	plan := model.ProjectShootPlan{
		BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: user, ProjectID: project.BusinessID,
		Questionnaire: model.JSONB(`{"people":"一家人","people_count":3}`), PlanContent: model.JSONB(`{"summary":"规则方案"}`),
		Tags: model.JSONB(`[{"name":"海边","category":"scene","source":"ai"}]`), ReferenceImages: model.JSONB(`[]`),
	}
	saved, err := repo.SaveProjectShootPlan(ctx, user, project.BusinessID, plan)
	if err != nil {
		t.Fatalf("创建拍摄策划失败: %v", err)
	}
	if saved.Revision != 1 || saved.OrgID != -1 {
		t.Fatalf("创建结果字段错误: %#v", saved)
	}
	loaded, err := repo.FindProjectShootPlan(ctx, user, project.BusinessID)
	if err != nil || loaded == nil || loaded.Revision != 1 {
		t.Fatalf("读取拍摄策划失败: %#v %v", loaded, err)
	}
	if _, err := repo.SaveProjectShootPlan(ctx, user, project.BusinessID, plan); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧修订号未被拒绝")
	}
	if _, err := repo.FindProjectShootPlan(tenant.Personal(context.Background(), other), other, project.BusinessID); err == nil {
		t.Fatal("跨用户读取未被拒绝")
	}

	tags, err := repo.EnsureUserTags(ctx, user, []string{"海边", "亲子"})
	if err != nil || len(tags) != 2 {
		t.Fatalf("创建标签失败: %#v %v", tags, err)
	}
	peopleCount := 3
	emptyShot := false
	inspiration := model.Inspiration{
		BaseModel: model.BaseModel{BusinessID: uuid.New()}, UserID: user,
		TagIDs: pq.StringArray{tags[0].BusinessID.String()}, ImageKey: "local_test.jpg", FileName: "参考.jpg",
		Data: model.JSONB(`{}`), InspirationAnalysis: model.InspirationAnalysis{AnalysisStatus: "succeeded", PeopleCount: &peopleCount, IsEmptyShot: &emptyShot},
	}
	if err := db.WithContext(ctx).Create(&inspiration).Error; err != nil {
		t.Fatalf("创建灵感图失败: %v", err)
	}
	matches, err := repo.MatchInspirationsByTags(ctx, user, []string{"海边"}, 0, 8)
	if err != nil || len(matches) != 1 || matches[0].BusinessID != inspiration.BusinessID {
		t.Fatalf("标签匹配失败: %#v %v", matches, err)
	}
	fallback, err := repo.MatchInspirationsByTags(ctx, user, nil, 3, 8)
	if err != nil || len(fallback) != 1 {
		t.Fatalf("人数兜底匹配失败: %#v %v", fallback, err)
	}

	hash := strings.Repeat("a", 64)
	loaded.QuestionnaireTokenHash = hash
	shared, err := repo.SaveProjectShootPlan(ctx, user, project.BusinessID, *loaded)
	if err != nil || shared.Revision != 2 {
		t.Fatalf("保存问卷令牌失败: %#v %v", shared, err)
	}
	public, publicProject, err := repo.FindPublicShootPlanQuestionnaire(context.Background(), hash)
	if err != nil || public.BusinessID != saved.BusinessID || publicProject.BusinessID != project.BusinessID {
		t.Fatalf("公开令牌读取失败: %#v %#v %v", public, publicProject, err)
	}
	answers, _ := json.Marshal(map[string]any{"people": "一家人", "people_count": 3, "location": "海边"})
	scoped := tenant.WithScope(context.Background(), tenant.Scope{OrgID: public.OrgID, UserID: public.UserID})
	submitted, err := repo.SubmitPublicShootPlanQuestionnaire(scoped, public.BusinessID, answers, model.JSONB(`[]`), model.JSONB(`[]`), time.Now().UTC())
	if err != nil {
		t.Fatalf("提交问卷失败: %v", err)
	}
	if submitted.QuestionnaireStatus != "submitted" || submitted.Revision != 3 || submitted.QuestionnaireSubmittedAt == nil {
		t.Fatalf("提交结果错误: %#v", submitted)
	}
	if _, _, err := repo.FindPublicShootPlanQuestionnaire(context.Background(), strings.Repeat("b", 64)); err == nil {
		t.Fatal("未知令牌未被拒绝")
	}
}
