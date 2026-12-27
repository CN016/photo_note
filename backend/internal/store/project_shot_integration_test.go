package store_test

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
	"github.com/photo-nini/backend/internal/projectstatus"
	"github.com/photo-nini/backend/internal/store"
	"github.com/photo-nini/backend/internal/tenant"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// shotTestDB 在显式独立测试库中新建随机 schema 并顺序执行全部迁移。
// beforeShot 在 000035 之前执行，用于写入旧版本项目，验证拍摄完成统计的迁移回填。
func shotTestDB(t *testing.T, beforeShot ...func(*gorm.DB)) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("PHOTO_NINI_TENANT_TEST_DSN")
	if dsn == "" {
		t.Skip("需要独立 PostgreSQL 测试库 PHOTO_NINI_TENANT_TEST_DSN")
	}
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(config.Database, "_test") {
		t.Fatal("拍摄完成集成测试要求独立且名称以 _test 结尾的数据库")
	}
	admin, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	schema := "project_shot_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if err = admin.Exec(`CREATE SCHEMA "` + schema + `"`).Error; err != nil {
		t.Fatal(err)
	}
	config.RuntimeParams["search_path"] = schema + ",public"
	config.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	registered := stdlib.RegisterConnConfig(config)
	connection, err := sql.Open("pgx", registered)
	if err != nil {
		t.Fatal(err)
	}
	connection.SetMaxOpenConns(4)
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: connection}), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true, TranslateError: true, Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		connection.Close()
		stdlib.UnregisterConnConfig(registered)
		admin.Exec(`DROP SCHEMA "` + schema + `" CASCADE`)
		adminSQL, _ := admin.DB()
		adminSQL.Close()
	})
	files, err := filepath.Glob(filepath.Join("..", "..", "migrations", "*.sql"))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if filepath.Base(file) == "000035_project_shot_progress.sql" {
			for _, prepare := range beforeShot {
				prepare(db)
			}
		}
		body, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if err = db.Exec(string(body)).Error; err != nil {
			t.Fatalf("迁移 %s 失败: %v", filepath.Base(file), err)
		}
	}
	return db
}

// TestProjectShotMigrationPostgres 核验迁移从旧 JSONB 正文回填的统计与 Go 计算完全一致，
// 覆盖嵌套节点、重复引用、无效引用、非图片附件、缺少 storekey 和字符串型完成标记。
func TestProjectShotMigrationPostgres(t *testing.T) {
	user := uuid.New()
	complexDocument := `{"type":"doc","content":[
		{"type":"inspirationImage","attrs":{"src":"inspiration://a","shotCompleted":true}},
		{"type":"inspirationImage","attrs":{"src":"inspiration://"}},
		{"type":"inspirationImage","attrs":{"src":"https://example.invalid/x","shotCompleted":true}},
		{"type":"projectAttachment","attrs":{"storekey":"k1","contentType":"image/jpeg","shotCompleted":false}},
		{"type":"projectAttachment","attrs":{"storekey":"k2","contentType":"application/pdf","shotCompleted":true}},
		{"type":"projectAttachment","attrs":{"storekey":"","contentType":"image/png","shotCompleted":true}},
		{"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[
			{"type":"inspirationImage","attrs":{"src":"inspiration://b","shotCompleted":true}},
			{"type":"inspirationImage","attrs":{"src":"inspiration://b","shotCompleted":false}}
		]}]}]}
	]}`
	samples := []struct {
		id          uuid.UUID
		document    string
		total, done int
		status      string
	}{
		{uuid.New(), complexDocument, 4, 2, projectstatus.ShotInProgress},
		{uuid.New(), `{"type":"doc","content":[{"type":"inspirationImage","attrs":{"src":"inspiration://a","shotCompleted":true}},{"type":"projectAttachment","attrs":{"storekey":"k1","contentType":"image/webp","shotCompleted":true}}]}`, 2, 2, projectstatus.ShotCompleted},
		{uuid.New(), `{"type":"doc","content":[{"type":"paragraph"}]}`, 0, 0, projectstatus.ShotUnfinished},
		{uuid.New(), `{"type":"doc","content":[{"type":"inspirationImage","attrs":{"src":"inspiration://a","shotCompleted":false}}]}`, 1, 0, projectstatus.ShotUnfinished},
		{uuid.New(), `{"type":"doc","content":[{"type":"inspirationImage","attrs":{"src":"inspiration://a","shotCompleted":"true"}},{"type":"inspirationImage","attrs":{"src":"inspiration:// "}}]}`, 2, 0, projectstatus.ShotUnfinished},
	}
	db := shotTestDB(t, func(db *gorm.DB) {
		for _, sample := range samples {
			if err := db.Exec(`INSERT INTO projects (business_id,orgid,user_id,title,cover_emoji,document) VALUES (?,-1,?,'旧拍摄项目','cover',?::jsonb)`, sample.id, user, sample.document).Error; err != nil {
				t.Fatal(err)
			}
		}
	})
	for _, sample := range samples {
		var item model.Project
		if err := db.Where("business_id = ? AND user_id = ?", sample.id, user).First(&item).Error; err != nil {
			t.Fatal(err)
		}
		summary := projectstatus.CalculateShot([]byte(sample.document), false)
		if item.ShotOverride || item.ShotTotal != sample.total || item.ShotDone != sample.done || item.ShotStatus != sample.status {
			t.Fatalf("迁移拍摄统计不符: got=%s %d/%d override=%v want=%s %d/%d", item.ShotStatus, item.ShotDone, item.ShotTotal, item.ShotOverride, sample.status, sample.done, sample.total)
		}
		if item.ShotTotal != summary.Total || item.ShotDone != summary.Done || item.ShotStatus != summary.Status {
			t.Fatalf("迁移与 Go 计算不一致: db=%s %d/%d go=%s %d/%d", item.ShotStatus, item.ShotDone, item.ShotTotal, summary.Status, summary.Done, summary.Total)
		}
	}
}

// TestProjectShotOperationsPostgres 在真实 PostgreSQL 上验证保存同步、逐张切换、手动全部完成、
// 覆盖态展开、修订冲突、更新时间保持、非法路径和拍摄完成三态筛选。
func TestProjectShotOperationsPostgres(t *testing.T) {
	db := shotTestDB(t)
	repo := store.NewPostgresStore(db)
	user := uuid.New()
	ctx := tenant.Personal(context.Background(), user)
	document := `{"type":"doc","content":[
		{"type":"paragraph","content":[{"type":"text","text":"脚本"}]},
		{"type":"inspirationImage","attrs":{"src":"inspiration://first"}},
		{"type":"inspirationImage","attrs":{"src":"inspiration://second"}},
		{"type":"projectAttachment","attrs":{"storekey":"local_ref","fileName":"ref.jpg","contentType":"image/jpeg"}},
		{"type":"projectAttachment","attrs":{"storekey":"local_pdf","fileName":"brief.pdf","contentType":"application/pdf"}}
	]}`
	item := model.Project{
		BaseModel: model.BaseModel{BusinessID: uuid.New(), OrgID: -1},
		UserID:    user, Title: "拍摄完成操作", CoverEmoji: "c", DocumentSchemaVersion: 1,
		Document: model.JSONB(document), Revision: 1,
	}
	if err := repo.CreateProject(ctx, &item, nil, nil); err != nil {
		t.Fatal(err)
	}
	if item.ShotTotal != 3 || item.ShotDone != 0 || item.ShotStatus != projectstatus.ShotUnfinished || item.ShotOverride {
		t.Fatalf("创建项目拍摄统计不符: %#v", item)
	}
	// 以数据库实际保存的时间为基准（PostgreSQL 精度为微秒，Go 时间为纳秒，直接比较内存对象会误报）。
	var stored model.Project
	if err := db.WithContext(ctx).Where("business_id = ? AND user_id = ?", item.BusinessID, user).First(&stored).Error; err != nil {
		t.Fatal(err)
	}
	createdAt, updatedAt := stored.CreatedAt, stored.UpdatedAt

	first, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, item.Revision, []int{1}, true)
	if err != nil {
		t.Fatal(err)
	}
	if first.ShotStatus != projectstatus.ShotInProgress || first.ShotDone != 1 || first.ShotTotal != 3 || first.ShotOverride || first.Revision != item.Revision+1 {
		t.Fatalf("单张完成后统计不符: %#v", first)
	}
	var afterFirst model.Project
	if err := db.WithContext(ctx).Where("business_id = ? AND user_id = ?", item.BusinessID, user).First(&afterFirst).Error; err != nil {
		t.Fatal(err)
	}
	if !afterFirst.CreatedAt.Equal(createdAt) || !afterFirst.UpdatedAt.Equal(updatedAt) {
		t.Fatalf("完成操作不应修改编辑时间: created %v -> %v, updated %v -> %v", createdAt, afterFirst.CreatedAt, updatedAt, afterFirst.UpdatedAt)
	}

	// 段落与 PDF 附件都不能写入完成标记；旧修订号必须被拒绝。
	if _, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, afterFirst.Revision, []int{0}, true); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("非图片节点未被拒绝: %v", err)
	}
	if _, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, afterFirst.Revision, []int{4}, true); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("PDF 附件未被拒绝: %v", err)
	}
	if _, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, afterFirst.Revision, []int{9}, true); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("越界路径未被拒绝: %v", err)
	}
	if _, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, afterFirst.Revision-1, []int{2}, true); !fault.Is(err, 409, "conflict") {
		t.Fatalf("旧修订号未被拒绝: %v", err)
	}

	// 手动勾选全部完成只改覆盖标记，不改写正文中的实际完成标记。
	overridden, err := repo.SetProjectShotCompletion(ctx, user, item.BusinessID, afterFirst.Revision, true)
	if err != nil {
		t.Fatal(err)
	}
	if overridden.ShotStatus != projectstatus.ShotCompleted || overridden.ShotDone != 3 || overridden.ShotTotal != 3 || !overridden.ShotOverride || overridden.Revision != first.Revision+1 {
		t.Fatalf("手动全部完成统计不符: %#v", overridden)
	}
	var afterOverride model.Project
	if err := db.WithContext(ctx).Where("business_id = ? AND user_id = ?", item.BusinessID, user).First(&afterOverride).Error; err != nil {
		t.Fatal(err)
	}
	if actual := projectstatus.CalculateShot(afterOverride.Document, false); actual.Done != 1 || actual.Total != 3 {
		t.Fatalf("手动完成不应改写正文实际标记: %#v", actual)
	}

	// 覆盖态下取消第二张：先落盘全部实际完成，再取消目标并清除覆盖，得到进行中 2/3。
	materialized, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, overridden.Revision, []int{2}, false)
	if err != nil {
		t.Fatal(err)
	}
	if materialized.ShotOverride || materialized.ShotStatus != projectstatus.ShotInProgress || materialized.ShotDone != 2 || materialized.ShotTotal != 3 || materialized.Revision != overridden.Revision+1 {
		t.Fatalf("覆盖态逐张取消统计不符: %#v", materialized)
	}
	var afterMaterialize model.Project
	if err := db.WithContext(ctx).Where("business_id = ? AND user_id = ?", item.BusinessID, user).First(&afterMaterialize).Error; err != nil {
		t.Fatal(err)
	}
	if actual := projectstatus.CalculateShot(afterMaterialize.Document, false); actual.Done != 2 || actual.Total != 3 || actual.Status != projectstatus.ShotInProgress {
		t.Fatalf("覆盖态展开后的正文实际标记不符: %#v", actual)
	}

	// 三态列表与过滤计数应基于同一统计列。
	items, total, counts, err := repo.ListProjectsByShotFiltered(ctx, user, "", "", 0, 20)
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(items) != 1 || counts.InProgress != 1 || counts.Unfinished != 0 || counts.Completed != 0 {
		t.Fatalf("拍摄完成筛选计数不符: total=%d items=%d counts=%#v err=%v", total, len(items), counts, err)
	}
	if filtered, _, _, err := repo.ListProjectsByShotFiltered(ctx, user, "", projectstatus.ShotCompleted, 0, 20); err != nil || len(filtered) != 0 {
		t.Fatalf("已完成筛选不应命中进行中项目: len=%d err=%v", len(filtered), err)
	}

	// 取消项目级勾选按实际完成数重算（而非恢复为未完成）；再逐张补完得到已完成。
	canceled, err := repo.SetProjectShotCompletion(ctx, user, item.BusinessID, materialized.Revision, false)
	if err != nil {
		t.Fatal(err)
	}
	if canceled.ShotOverride || canceled.ShotStatus != projectstatus.ShotInProgress || canceled.ShotDone != 2 {
		t.Fatalf("取消勾选未按实际完成数重算: %#v", canceled)
	}
	allDone, err := repo.SetProjectShotItemCompletion(ctx, user, item.BusinessID, canceled.Revision, []int{2}, true)
	if err != nil {
		t.Fatal(err)
	}
	if allDone.ShotOverride || allDone.ShotStatus != projectstatus.ShotCompleted || allDone.ShotDone != 3 || allDone.ShotTotal != 3 {
		t.Fatalf("逐张全部完成后统计不符: %#v", allDone)
	}

	// 全部实际已完成时再勾选/取消，取消后仍应为已完成 3/3。
	overrideAgain, err := repo.SetProjectShotCompletion(ctx, user, item.BusinessID, allDone.Revision, true)
	if err != nil {
		t.Fatal(err)
	}
	recomputed, err := repo.SetProjectShotCompletion(ctx, user, item.BusinessID, overrideAgain.Revision, false)
	if err != nil {
		t.Fatal(err)
	}
	if recomputed.ShotOverride || recomputed.ShotStatus != projectstatus.ShotCompleted || recomputed.ShotDone != 3 || recomputed.ShotTotal != 3 {
		t.Fatalf("取消全部完成后的重算不符: %#v", recomputed)
	}

	var final model.Project
	if err := db.WithContext(ctx).Where("business_id = ? AND user_id = ?", item.BusinessID, user).First(&final).Error; err != nil {
		t.Fatal(err)
	}
	if !final.UpdatedAt.Equal(updatedAt) {
		t.Fatalf("完成与勾选操作不应修改 updated_at: before=%v after=%v", updatedAt, final.UpdatedAt)
	}
	if final.DeletedAt != nil || !final.CreatedAt.Equal(createdAt) {
		t.Fatalf("完成操作不应修改删除状态或创建时间: %#v", final)
	}
}
