package projectdoc

import (
	"bytes"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/google/uuid"
)

func decodeJSON(t *testing.T, value []byte) any {
	t.Helper()
	var parsed any
	if err := json.Unmarshal(value, &parsed); err != nil {
		t.Fatalf("测试 JSON 无法解析: %v", err)
	}
	return parsed
}

// TestRemoveInspiration 覆盖嵌套、重复、表格、任务列表、空容器规范化与其他图片保留。
func TestRemoveInspiration(t *testing.T) {
	id := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	target := "inspiration://" + id.String()
	document := []byte(`{
		"type":"doc",
		"attrs":{"custom":true},
		"content":[
			{"type":"paragraph","content":[{"type":"text","text":"开头"}]},
			{"type":"inspirationImage","attrs":{"src":"` + target + `","width":80,"shotCompleted":true}},
			{"type":"inspirationImage","attrs":{"src":"` + target + `","width":100}},
			{"type":"inspirationImage","attrs":{"src":"` + target + `-extra","width":100}},
			{"type":"blockquote","content":[{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]},
			{"type":"bulletList","content":[
				{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"保留"}]},{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]},
				{"type":"listItem","content":[{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]}
			]},
			{"type":"taskList","content":[
				{"type":"taskItem","attrs":{"checked":true},"content":[{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]}
			]},
			{"type":"table","content":[
				{"type":"tableRow","content":[
					{"type":"tableHeader","content":[{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]},
					{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text","text":"单元格"}]},{"type":"inspirationImage","attrs":{"src":"` + target + `"}}]}
				]}
			]}
		]
	}`)
	expected := []byte(`{
		"type":"doc",
		"attrs":{"custom":true},
		"content":[
			{"type":"paragraph","content":[{"type":"text","text":"开头"}]},
			{"type":"inspirationImage","attrs":{"src":"` + target + `-extra","width":100}},
			{"type":"blockquote","content":[{"type":"paragraph"}]},
			{"type":"bulletList","content":[
				{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"保留"}]}]},
				{"type":"listItem","content":[{"type":"paragraph"}]}
			]},
			{"type":"taskList","content":[
				{"type":"taskItem","attrs":{"checked":true},"content":[{"type":"paragraph"}]}
			]},
			{"type":"table","content":[
				{"type":"tableRow","content":[
					{"type":"tableHeader","content":[{"type":"paragraph"}]},
					{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text","text":"单元格"}]}]}
				]}
			]}
		]
	}`)
	result, changed, err := RemoveInspiration(document, id)
	if err != nil || !changed {
		t.Fatalf("删除未按预期执行 changed=%v err=%v", changed, err)
	}
	if !reflect.DeepEqual(decodeJSON(t, result), decodeJSON(t, expected)) {
		t.Fatalf("清理结果不符:\n got=%s\nwant=%s", result, expected)
	}
}

// TestRemoveInspirationOnlyImageDocument 验证正文只有目标图片时补空段落，保持文档非空。
func TestRemoveInspirationOnlyImageDocument(t *testing.T) {
	id := uuid.New()
	document := []byte(`{"type":"doc","content":[{"type":"inspirationImage","attrs":{"src":"inspiration://` + id.String() + `"}}]}`)
	result, changed, err := RemoveInspiration(document, id)
	if err != nil || !changed {
		t.Fatalf("单图文档未清理 changed=%v err=%v", changed, err)
	}
	expected := decodeJSON(t, []byte(`{"type":"doc","content":[{"type":"paragraph"}]}`))
	if !reflect.DeepEqual(decodeJSON(t, result), expected) {
		t.Fatalf("单图文档未补空段落: %s", result)
	}
}

// TestRemoveInspirationNoMatchKeepsBytes 验证无匹配时不改写原文档，调用方据此不改 revision。
func TestRemoveInspirationNoMatchKeepsBytes(t *testing.T) {
	id := uuid.New()
	document := []byte(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"不变"}]}]}`)
	result, changed, err := RemoveInspiration(document, id)
	if err != nil || changed {
		t.Fatalf("无匹配时不应变化 changed=%v err=%v", changed, err)
	}
	if !bytes.Equal(result, document) {
		t.Fatalf("无匹配时改写了原文档: %s", result)
	}
}

// TestRemoveInspirationInvalidDocument 验证损坏或非对象 JSON 返回错误而不是静默写成空文档。
func TestRemoveInspirationInvalidDocument(t *testing.T) {
	for _, document := range [][]byte{nil, []byte(`{`), []byte(`[]`), []byte(`null`)} {
		if _, changed, err := RemoveInspiration(document, uuid.New()); err == nil || changed {
			t.Fatalf("非法文档应报错: %q changed=%v err=%v", document, changed, err)
		}
	}
}
