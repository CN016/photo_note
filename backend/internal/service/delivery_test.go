package service

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/photo-nini/backend/internal/domain/fault"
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
