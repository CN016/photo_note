package model

import (
	"testing"
	"time"
)

// TestProjectShootingFingerprintIgnoresCardDetails 确保新增的拍摄内容和定位坐标不会改变既有档期指纹。
func TestProjectShootingFingerprintIgnoresCardDetails(t *testing.T) {
	start := time.Date(2026, 12, 29, 6, 0, 0, 0, time.UTC)
	end := start.Add(3 * time.Hour)
	base := ProjectShooting{
		StartAt: &start, EndAt: &end, Location: "江边公园", Person: "一家人", Kind: "photo",
	}
	lat, lng := 31.2304, 121.4737
	withDetails := base
	withDetails.Content = "家庭纪实"
	withDetails.LocationLat = &lat
	withDetails.LocationLng = &lng
	if got, want := withDetails.Fingerprint(), base.Fingerprint(); got != want {
		t.Fatalf("卡片补充字段改变了档期指纹：got %s want %s", got, want)
	}
}
