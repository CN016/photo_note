package service

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
	"github.com/photo-nini/backend/internal/model"
)

// TestDeliveryRatingValidation 覆盖不依赖数据库的星级与预下载入参校验。
func TestDeliveryRatingValidation(t *testing.T) {
	s := &DeliveryService{}
	if _, err := s.Rate(context.Background(), uuid.New(), []uuid.UUID{uuid.New()}, 6); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("超出星级未拒绝: %v", err)
	}
	if _, err := s.Rate(context.Background(), uuid.New(), nil, 3); !fault.Is(err, 400, "invalid_request") {
		t.Fatalf("空照片清单未拒绝: %v", err)
	}
	if _, err := s.SavePreload(context.Background(), uuid.New(), "guest", DeliveryPreloadInput{}); !fault.Is(err, 400, "invalid_request") {
		t.Fatalf("未知受众未拒绝: %v", err)
	}
	in := DeliveryInput{Title: "测试", LimitMode: "max", SelectionLimit: 1, PublishMinRating: 6}
	if err := validateDeliveryInput(in); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("最低星级超出范围未拒绝: %v", err)
	}
}

// TestDeliveryPreloadIDs 验证照片清单去重、UUID 格式和有效范围。
func TestDeliveryPreloadIDs(t *testing.T) {
	id := uuid.NewString()
	valid := map[string]bool{id: true}
	if got, err := preloadIDs([]string{id, id}, valid, "wanted_ids"); err == nil || got != nil {
		t.Fatal("重复照片未被拒绝")
	}
	if _, err := preloadIDs([]string{"not-a-uuid"}, valid, "wanted_ids"); err == nil {
		t.Fatal("无效 UUID 未被拒绝")
	}
	if _, err := preloadIDs([]string{uuid.NewString()}, valid, "wanted_ids"); err == nil {
		t.Fatal("未发布照片未被拒绝")
	}
	if got, err := preloadIDs([]string{id}, valid, "wanted_ids"); err != nil || len(got) != 1 {
		t.Fatal(got, err)
	}
}

// TestDeliveryFilterIDs 验证预下载读取时过滤已删除或旧轮次照片并去重。
func TestDeliveryFilterIDs(t *testing.T) {
	valid := map[string]bool{"a": true, "b": true}
	got := filterIDs([]string{"a", "x", "a", "b"}, valid)
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatal(got)
	}
}

// TestDeliveryPurgeRange 验证低星清理只允许一星或二星，最高星级范围不能进入仓库层。
func TestDeliveryPurgeRange(t *testing.T) {
	s := &DeliveryService{}
	if _, err := s.Purge(context.Background(), uuid.New(), []uuid.UUID{uuid.New()}, 3); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("三星清理未拒绝: %v", err)
	}
	if _, err := s.Purge(context.Background(), uuid.New(), []uuid.UUID{uuid.New()}, 0); !fault.Is(err, 422, "validation_failed") {
		t.Fatalf("零星级清理未拒绝: %v", err)
	}
}

// TestDeliveryClientRatingSelection 验证客户 5 星按发布顺序进入精修清单，其他星级不进入。
func TestDeliveryClientRatingSelection(t *testing.T) {
	photos := []string{"a", "b", "c", "d"}
	ratings := map[string]int{"a": 4, "b": 5, "c": 3, "d": 5}
	got := ratingSelectionIDs(photos, ratings)
	if len(got) != 2 || got[0] != "b" || got[1] != "d" {
		t.Fatal(got)
	}
	if len(ratingSelectionIDs(photos, map[string]int{"a": 4, "b": 3})) != 0 {
		t.Fatal("非 5 星不应进入精修清单")
	}
}

// TestDeliveryParseClientRatings 验证旧轮次空值和损坏 JSON 安全回退为空映射。
func TestDeliveryParseClientRatings(t *testing.T) {
	if got := parseClientRatings(model.JSONB(`{"a":5,"b":4}`)); got["a"] != 5 || got["b"] != 4 {
		t.Fatal(got)
	}
	if got := parseClientRatings(nil); len(got) != 0 {
		t.Fatal(got)
	}
	if got := parseClientRatings(model.JSONB(`not-json`)); len(got) != 0 {
		t.Fatal(got)
	}
}
