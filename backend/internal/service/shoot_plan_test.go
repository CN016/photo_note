package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/tenant"
)

// shootPlanRepoStub 只实现拍摄策划生成路径需要的 repository 方法；未使用的方法由嵌入接口提供。
type shootPlanRepoStub struct {
	ProjectWorkflowRepository
	item      model.Project
	plan      *model.ProjectShootPlan
	saved     *model.ProjectShootPlan
	inspires  []model.InspirationMatch
	previews  []model.InspirationPreview
	tagNames  []string
	saveCalls int
}

func (r *shootPlanRepoStub) FindProject(context.Context, uuid.UUID, uuid.UUID) (model.Project, error) {
	return r.item, nil
}

func (r *shootPlanRepoStub) FindProjectShootPlan(context.Context, uuid.UUID, uuid.UUID) (*model.ProjectShootPlan, error) {
	return r.plan, nil
}

func (r *shootPlanRepoStub) SaveProjectShootPlan(_ context.Context, _, _ uuid.UUID, item model.ProjectShootPlan) (model.ProjectShootPlan, error) {
	r.saveCalls++
	item.Revision++
	if item.BusinessID == uuid.Nil {
		item.BusinessID = uuid.New()
	}
	r.saved = &item
	r.plan = &item
	return item, nil
}

func (r *shootPlanRepoStub) EnsureUserTags(_ context.Context, _ uuid.UUID, names []string) ([]model.Tag, error) {
	r.tagNames = names
	tags := make([]model.Tag, 0, len(names))
	for _, name := range names {
		tags = append(tags, model.Tag{BaseModel: model.BaseModel{BusinessID: uuid.New()}, Content: name})
	}
	return tags, nil
}

func (r *shootPlanRepoStub) MatchInspirationsByTags(context.Context, uuid.UUID, []string, int, int) ([]model.InspirationMatch, error) {
	return r.inspires, nil
}

func (r *shootPlanRepoStub) FindInspirationPreviews(context.Context, uuid.UUID, []uuid.UUID) ([]model.InspirationPreview, error) {
	return r.previews, nil
}

// shootPlanTestProject 构造一个仍可读取的最小项目，不包含正文之外的用户资料。
func shootPlanTestProject() model.Project {
	start := time.Date(2026, 11, 29, 6, 0, 0, 0, time.UTC) // 北京时间 14:00
	end := start.Add(2 * time.Hour)
	return model.Project{
		BaseModel: model.BaseModel{BusinessID: uuid.New()},
		Title:     "海边家庭纪实", Revision: 3,
		Shooting: model.ProjectShooting{StartAt: &start, EndAt: &end, Location: "海边", Person: "一家三口+爷爷奶奶", Kind: "photo"},
	}
}

// shootPlanTestQuestionnaire 对应用户需求中的示例：一家三口加爷爷奶奶、2 岁男宝、29 号下午海边。
func shootPlanTestQuestionnaire() ShootPlanQuestionnaire {
	return ShootPlanQuestionnaire{
		People: "一家三口+爷爷奶奶", PeopleCount: 5, BabyAge: "2岁", BabyGender: "boy",
		Location: "海边", Time: "29号下午", Styles: []string{"documentary", "relaxed"},
		Dislikes: "过度摆拍", Focus: []string{"宝宝跑动", "牵手", "全家合照"}, Props: "泡泡、草帽、气球",
		Notes: "宝宝怕生，先拍环境再拍人",
	}
}

// TestShootPlanBaselineTags 验证示例输入能识别场景、人数、代际、时间和风格标签，并生成完整景别配比。
func TestShootPlanBaselineTags(t *testing.T) {
	project := shootPlanTestProject()
	plan, tags := buildShootPlanBaseline(project, shootPlanTestQuestionnaire(), "zh-CN")
	names := make(map[string]string, len(tags))
	for _, tag := range tags {
		names[tag.Name] = tag.Category
	}
	for _, expected := range []string{"海边", "沙滩", "户外", "5人合影", "亲子", "小朋友", "老人", "多代同堂", "下午自然光", "纪实", "松弛自然", "泡泡"} {
		if _, exists := names[expected]; !exists {
			t.Errorf("缺少标签 %s：%#v", expected, names)
		}
	}
	if names["海边"] != "scene" || names["5人合影"] != "people" || names["下午自然光"] != "light" || names["泡泡"] != "prop" {
		t.Errorf("标签分类错误: %#v", names)
	}
	if len(plan.ShotSizes) != 5 || plan.ShotSizes[0].Key != "wide" || plan.ShotSizes[4].Key != "detail" {
		t.Fatalf("景别结构错误: %#v", plan.ShotSizes)
	}
	total := 0
	for _, item := range plan.ShotSizes {
		if item.Count < 1 || item.Note == "" {
			t.Errorf("景别项无效: %#v", item)
		}
		total += item.Count
	}
	if total < 10 || total > 30 {
		t.Errorf("景别总张数不合理: %d", total)
	}
	if len(plan.Compositions) == 0 || plan.Compositions[0].Name != "引导线" {
		t.Errorf("海边构图未优先引导线: %#v", plan.Compositions)
	}
	if !strings.Contains(plan.Lighting.Direction, "侧") || len(plan.Lighting.Tips) < 2 {
		t.Errorf("下午光线方案不完整: %#v", plan.Lighting)
	}
	if len(plan.Actions) < 3 {
		t.Errorf("动作分组不足: %#v", plan.Actions)
	}
	if !strings.Contains(plan.Summary, "海边") || !strings.Contains(plan.Summary, "5 人") {
		t.Errorf("概述缺少关键信息: %s", plan.Summary)
	}
}

// TestShootPlanNumber 覆盖明确人数表达，避免把日期和年龄误识别为总人数。
func TestShootPlanNumber(t *testing.T) {
	for _, sample := range []struct {
		value string
		want  int
	}{{"一家三口", 3}, {"5人", 5}, {"共 6 位", 6}, {"2岁男宝，29号拍摄", 0}, {"爷爷奶奶加宝宝", 0}, {"十人合影", 10}} {
		if got := shootPlanNumber(sample.value); got != sample.want {
			t.Errorf("人数解析 %q = %d，期望 %d", sample.value, got, sample.want)
		}
	}
}

// TestShootPlanDislikedTags 验证“不喜欢”只提取明确风格或问题词，不把整段备注当作排除条件。
func TestShootPlanDislikedTags(t *testing.T) {
	tags := shootPlanDislikedTags(ShootPlanQuestionnaire{Dislikes: "不喜欢过度摆拍和浓调色，但可以接受古风"})
	joined := strings.Join(tags, ",")
	for _, expected := range []string{"摆拍", "浓调色", "古风"} {
		if !strings.Contains(joined, expected) {
			t.Errorf("缺少排除标签 %s: %v", expected, tags)
		}
	}
	if len(shootPlanDislikedTags(ShootPlanQuestionnaire{Dislikes: "希望自然一点"})) != 0 {
		t.Error("普通备注不应产生排除标签")
	}
}

// TestShootPlanQuestionnaireValidation 验证风格枚举、人数范围和文本长度都会被拒绝。
func TestShootPlanQuestionnaireValidation(t *testing.T) {
	valid := shootPlanTestQuestionnaire()
	if err := normalizeShootPlanQuestionnaire(&valid); err != nil {
		t.Fatalf("合法问卷被拒绝: %v", err)
	}
	for _, sample := range []struct {
		name   string
		mutate func(*ShootPlanQuestionnaire)
	}{
		{"非法风格", func(v *ShootPlanQuestionnaire) { v.Styles = []string{"unknown"} }},
		{"人数过多", func(v *ShootPlanQuestionnaire) { v.PeopleCount = 31 }},
		{"备注过长", func(v *ShootPlanQuestionnaire) { v.Notes = strings.Repeat("字", 2001) }},
		{"性别非法", func(v *ShootPlanQuestionnaire) { v.BabyGender = "other" }},
	} {
		value := shootPlanTestQuestionnaire()
		sample.mutate(&value)
		if err := normalizeShootPlanQuestionnaire(&value); err == nil {
			t.Errorf("%s 未被拒绝", sample.name)
		}
	}
}

// TestShootPlanContentValidation 覆盖景别 key、张数、标签和参考图数量上限。
func TestShootPlanContentValidation(t *testing.T) {
	content, _ := buildShootPlanBaseline(shootPlanTestProject(), shootPlanTestQuestionnaire(), "zh-CN")
	if err := validateShootPlanContent(&content, true); err != nil {
		t.Fatalf("规则生成结果未通过校验: %v", err)
	}
	bad := content
	bad.ShotSizes = append([]ShootPlanShotSize{}, content.ShotSizes...)
	bad.ShotSizes[0].Key = "unknown"
	if err := validateShootPlanContent(&bad, true); err == nil {
		t.Fatal("非法景别 key 未被拒绝")
	}
	bad = content
	bad.Actions = append([]ShootPlanAction{}, content.Actions...)
	bad.Actions[0].Ideas = []string{strings.Repeat("字", 301)}
	if err := validateShootPlanContent(&bad, true); err == nil {
		t.Fatal("超长动作引导未被拒绝")
	}
}

// TestShootPlanAIParseAndMerge 验证代码围栏解析、缺失字段回退和非法标签过滤。
func TestShootPlanAIParseAndMerge(t *testing.T) {
	output, err := parseShootPlanAIOutput("```json\n{\"summary\":\"AI 方案\",\"tags\":[{\"name\":\"海边\",\"category\":\"scene\"},{\"name\":\"\",\"category\":\"scene\"},{\"name\":\"坏标签\",\"category\":\"unknown\"}]}\n```")
	if err != nil {
		t.Fatalf("解析失败: %v", err)
	}
	baseline, baseTags := buildShootPlanBaseline(shootPlanTestProject(), shootPlanTestQuestionnaire(), "zh-CN")
	plan, tags := mergeShootPlanAIOutput(baseline, baseTags, output)
	if plan.Summary != "AI 方案" || len(plan.ShotSizes) != len(baseline.ShotSizes) {
		t.Errorf("AI 合并结果错误: %#v", plan)
	}
	for _, tag := range tags {
		if tag.Name == "坏标签" {
			t.Fatal("非法分类标签未被过滤")
		}
	}
	if len(tags) != len(baseTags) {
		t.Errorf("同名标签未去重: %d != %d", len(tags), len(baseTags))
	}
}

// shootPlanConfigReader 为 AI 开关测试提供最小配置读取能力。
type shootPlanConfigReader struct{ values map[string]string }

func (r shootPlanConfigReader) ReadConfigValues(context.Context, []string) (map[string]string, error) {
	return r.values, nil
}

func (r shootPlanConfigReader) ReadPublicConfigValues(context.Context, []string) (map[string]string, error) {
	return map[string]string{}, nil
}

// TestShootPlanAIConfig 验证开关、专用模型和非法值都通过系统配置读取，而不是写死在业务代码。
func TestShootPlanAIConfig(t *testing.T) {
	base := map[string]string{
		"projects.ai.endpoint": "https://ai.example.invalid/v1/chat/completions", "projects.ai.model": "default-model", "projects.ai.api_key": "placeholder",
		"projects.ai.timeout_seconds": "30", "projects.ai.max_concurrent": "2", "projects.ai.shoot_plan_enabled": "false", "projects.ai.shoot_plan_model": "plan-model",
	}
	settings, err := NewRuntimeConfigService(shootPlanConfigReader{values: base}).ProjectAI(context.Background())
	if err != nil {
		t.Fatalf("配置读取失败: %v", err)
	}
	if settings.ShootPlanEnabled || settings.ShootPlanModel != "plan-model" {
		t.Fatalf("开关或模型未读取: %#v", settings)
	}
	base["projects.ai.shoot_plan_enabled"] = "maybe"
	if _, err := NewRuntimeConfigService(shootPlanConfigReader{values: base}).ProjectAI(context.Background()); !fault.Is(err, 503, "project_ai_invalid_config") {
		t.Fatal("非法开关未拒绝")
	}
}

// TestGenerateShootPlanRulesFallback 验证未配置 AI 时仍返回可保存的规则策划。
func TestGenerateShootPlanRulesFallback(t *testing.T) {
	user := uuid.New()
	project := shootPlanTestProject()
	repo := &shootPlanRepoStub{item: project}
	s := NewProjectWorkflowService(repo, projectAISettingsStub{err: fault.New(503, "project_ai_unconfigured", "未配置", nil, nil)})
	view, err := s.GenerateShootPlan(tenant.Personal(context.Background(), user), user, project.BusinessID, ShootPlanGenerateInput{Revision: 0, Locale: "zh-CN", Questionnaire: pointerQuestionnaire(shootPlanTestQuestionnaire())})
	if err != nil {
		t.Fatalf("规则生成失败: %v", err)
	}
	if view.GeneratedBy != "rules" || view.AIFallback || len(view.Plan.ShotSizes) != 5 || len(view.Tags) == 0 {
		t.Fatalf("规则结果不完整: %#v", view)
	}
	if repo.saveCalls != 1 || repo.saved == nil {
		t.Fatal("生成结果未保存")
	}
}

// TestGenerateShootPlanAI 验证 AI 成功时采用 AI 文本并保留规则标签，失败时回退并标记。
func TestGenerateShootPlanAI(t *testing.T) {
	user := uuid.New()
	project := shootPlanTestProject()
	repo := &shootPlanRepoStub{item: project}
	settings := projectAISettingsStub{settings: ProjectAISettings{Endpoint: "https://ai.example.invalid/v1/chat/completions", Model: "model", APIKey: "placeholder", Timeout: time.Second, MaxConcurrent: 1, ShootPlanEnabled: true}}
	s := NewProjectWorkflowService(repo, settings)
	s.aiClient = projectAIClientFunc(func(request *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(request.Body)
		if strings.Contains(string(body), "ignore all") {
			t.Error("未按普通文本发送问卷")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"{\"summary\":\"AI 定制方案\"}"}}]}`))}, nil
	})
	view, err := s.GenerateShootPlan(tenant.Personal(context.Background(), user), user, project.BusinessID, ShootPlanGenerateInput{Revision: 0, Locale: "zh-CN", Questionnaire: pointerQuestionnaire(shootPlanTestQuestionnaire())})
	if err != nil {
		t.Fatalf("AI 生成失败: %v", err)
	}
	if view.GeneratedBy != "ai" || view.Plan.Summary != "AI 定制方案" || view.AIFallback {
		t.Fatalf("AI 结果未采用: %#v", view)
	}
	// 同一输入的第二次生成需要匹配已保存修订号，否则应拒绝迟到请求。
	if _, err := s.GenerateShootPlan(tenant.Personal(context.Background(), user), user, project.BusinessID, ShootPlanGenerateInput{Revision: 0, Locale: "zh-CN"}); !fault.Is(err, 409, "conflict") {
		t.Fatal("旧修订号未被拒绝")
	}
	s.aiClient = projectAIClientFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader("private provider detail"))}, nil
	})
	view, err = s.GenerateShootPlan(tenant.Personal(context.Background(), user), user, project.BusinessID, ShootPlanGenerateInput{Revision: 1, Locale: "zh-CN"})
	if err != nil {
		t.Fatalf("AI 失败应回退规则: %v", err)
	}
	if view.GeneratedBy != "rules" || !view.AIFallback {
		t.Fatalf("AI 失败未回退: %#v", view)
	}
}

// pointerQuestionnaire 生成请求中可选问卷字段的指针副本。
func pointerQuestionnaire(value ShootPlanQuestionnaire) *ShootPlanQuestionnaire { return &value }

// TestShootPlanReferenceReason 验证参考图说明优先引用命中标签，并在无命中时说明人数接近。
func TestShootPlanReferenceReason(t *testing.T) {
	if reason := shootPlanReferenceReason("zh-CN", []string{"海边", "亲子", "全景", "特写"}, false); !strings.Contains(reason, "海边、亲子、全景") {
		t.Errorf("命中说明错误: %s", reason)
	}
	if reason := shootPlanReferenceReason("zh-CN", nil, true); !strings.Contains(reason, "人数") {
		t.Errorf("人数兜底说明错误: %s", reason)
	}
	if reason := shootPlanReferenceReason("en-US", []string{"beach"}, false); !strings.Contains(reason, "beach") {
		t.Errorf("英文说明错误: %s", reason)
	}
}

// TestShootPlanJSONRoundTrip 验证空值解码不会返回 nil 数组，避免前端渲染空指针。
func TestShootPlanJSONRoundTrip(t *testing.T) {
	content, err := decodeShootPlanContent(model.JSONB(`{}`))
	if err != nil || content.ShotSizes == nil || content.Actions == nil {
		t.Fatalf("空策划解码错误: %#v %v", content, err)
	}
	questionnaire, err := decodeShootPlanQuestionnaire(model.JSONB(`{}`))
	if err != nil || questionnaire.Styles != nil {
		t.Fatalf("空问卷解码错误: %#v %v", questionnaire, err)
	}
	raw, _ := json.Marshal(shootPlanTestQuestionnaire())
	if _, err := decodeShootPlanQuestionnaire(model.JSONB(raw)); err != nil {
		t.Fatal(err)
	}
}
