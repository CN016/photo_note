package store

import (
	"encoding/json"
	"testing"
)

// TestSetShotCompletedAtPath 验证逐张完成写入、非图片节点拒绝以及手动全部完成覆盖后的展开。
func TestSetShotCompletedAtPath(t *testing.T) {
	document := `{"type":"doc","content":[
		{"type":"inspirationImage","attrs":{"src":"inspiration://one"}},
		{"type":"projectAttachment","attrs":{"storekey":"file-two","fileName":"two.jpg","contentType":"image/jpeg"}},
		{"type":"projectAttachment","attrs":{"storekey":"file-three","fileName":"three.pdf","contentType":"application/pdf"}}
	]}`
	if _, err := setShotCompletedAtPath([]byte(document), []int{2}, true, false); err == nil {
		t.Fatal("non-image attachment should be rejected")
	}
	updated, err := setShotCompletedAtPath([]byte(document), []int{1}, true, false)
	if err != nil {
		t.Fatalf("set item failed: %v", err)
	}
	var root struct {
		Content []struct {
			Attrs map[string]any `json:"attrs"`
		} `json:"content"`
	}
	if err := json.Unmarshal(updated, &root); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	if root.Content[0].Attrs["shotCompleted"] == true || root.Content[1].Attrs["shotCompleted"] != true {
		t.Fatalf("unexpected completion flags: %#v", root.Content)
	}
	materialized, err := setShotCompletedAtPath([]byte(document), []int{1}, false, true)
	if err != nil {
		t.Fatalf("materialize failed: %v", err)
	}
	if err := json.Unmarshal(materialized, &root); err != nil {
		t.Fatalf("invalid materialized JSON: %v", err)
	}
	if root.Content[0].Attrs["shotCompleted"] != true || root.Content[1].Attrs["shotCompleted"] != false {
		t.Fatalf("unexpected materialized flags: %#v", root.Content)
	}
	if root.Content[2].Attrs["shotCompleted"] != nil {
		t.Fatalf("PDF attachment must not receive a shot flag: %#v", root.Content[2].Attrs)
	}
}
