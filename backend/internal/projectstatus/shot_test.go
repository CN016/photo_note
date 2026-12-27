package projectstatus

import "testing"

// TestCalculateShot 覆盖空脚本、部分完成、全部完成、手动覆盖和非法文档。
func TestCalculateShot(t *testing.T) {
	partial := `{"type":"doc","content":[
		{"type":"inspirationImage","attrs":{"src":"inspiration://one","shotCompleted":true}},
		{"type":"projectAttachment","attrs":{"storekey":"two","fileName":"two.jpg","contentType":"image/jpeg"}},
		{"type":"projectAttachment","attrs":{"storekey":"three","fileName":"three.pdf","contentType":"application/pdf"}},
		{"type":"inspirationImage","attrs":{"src":"inspiration://four","shotCompleted":false}}
	]}`
	tests := []struct {
		name       string
		document   string
		override   bool
		wantTotal  int
		wantActual int
		wantDone   int
		wantStatus string
	}{
		{"空文档", `{"type":"doc","content":[]}`, false, 0, 0, 0, ShotUnfinished},
		{"部分完成", partial, false, 3, 1, 1, ShotInProgress},
		{"全部完成", `{"type":"doc","content":[{"type":"inspirationImage","attrs":{"src":"inspiration://one","shotCompleted":true}}]}`, false, 1, 1, 1, ShotCompleted},
		{"手动覆盖未完成", partial, true, 3, 1, 3, ShotCompleted},
		{"手动覆盖空脚本", `{"type":"doc","content":[]}`, true, 0, 0, 0, ShotCompleted},
		{"无效文档", `{`, false, 0, 0, 0, ShotUnfinished},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := CalculateShot([]byte(tt.document), tt.override)
			if got.Total != tt.wantTotal || got.ActualDone != tt.wantActual || got.Done != tt.wantDone || got.Status != tt.wantStatus {
				t.Fatalf("got %+v, want total=%d actual=%d done=%d status=%s", got, tt.wantTotal, tt.wantActual, tt.wantDone, tt.wantStatus)
			}
		})
	}
}
