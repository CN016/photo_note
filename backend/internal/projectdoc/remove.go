// Package projectdoc 提供拍摄策划正文的纯结构变换，不依赖数据库与 HTTP。
package projectdoc

import (
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
)

// inspirationBlockTypes 是删除节点后必须至少保留一个块级子节点的容器类型。
// 这些容器只有在确实移除了指定灵感图后才补空段落；未命中的文档保持原始字节不变。
var inspirationBlockTypes = map[string]bool{
	"doc": true, "blockquote": true, "listItem": true, "taskItem": true, "tableCell": true, "tableHeader": true,
}

// RemoveInspiration 从策划 ProseMirror 文档中移除所有指向指定灵感图的 inspirationImage 节点。
// 任意嵌套层级、重复引用都会移除；其他灵感图、附件、文本与属性保持不变。
// 变更后的空容器补一个空段落，避免前端兼容性校验拒绝空列表项或空表格单元。
// 返回 changed=false 时 newDocument 沿用传入的原始字节，调用方不应递增修订号。
func RemoveInspiration(document []byte, inspirationID uuid.UUID) (newDocument []byte, changed bool, err error) {
	if len(document) == 0 {
		return nil, false, fmt.Errorf("策划正文为空")
	}
	var root map[string]any
	if err := json.Unmarshal(document, &root); err != nil {
		return nil, false, fmt.Errorf("策划正文不是有效 JSON: %w", err)
	}
	if root == nil {
		return nil, false, fmt.Errorf("策划正文必须是 JSON 对象")
	}
	target := "inspiration://" + inspirationID.String()
	changed = removeTarget(root, target)
	if !changed {
		return document, false, nil
	}
	normalizeChangedContainer(root)
	encoded, err := json.Marshal(root)
	if err != nil {
		return nil, false, fmt.Errorf("编码策划正文失败: %w", err)
	}
	return encoded, true, nil
}

// removeTarget 深度优先删除目标图片节点；仅当某节点确实失去目标子节点时整理其空容器。
func removeTarget(node map[string]any, target string) bool {
	content, ok := node["content"].([]any)
	if !ok {
		return false
	}
	next := make([]any, 0, len(content))
	nodeChanged := false
	for _, raw := range content {
		child, isObject := raw.(map[string]any)
		if isObject && isTargetImage(child, target) {
			nodeChanged = true
			continue
		}
		if isObject && removeTarget(child, target) {
			nodeChanged = true
			normalizeChangedContainer(child)
		}
		next = append(next, raw)
	}
	if !nodeChanged {
		return false
	}
	node["content"] = next
	return true
}

// isTargetImage 只匹配明确的 inspirationImage 与完整 inspiration://UUID 引用，避免误删同名附件或前缀相同的其他图片。
func isTargetImage(node map[string]any, target string) bool {
	if kind, _ := node["type"].(string); kind != "inspirationImage" {
		return false
	}
	attrs, _ := node["attrs"].(map[string]any)
	source, _ := attrs["src"].(string)
	return source == target
}

// normalizeChangedContainer 为因删除图片而变空的块容器补空段落；仅对白名单容器生效。
func normalizeChangedContainer(node map[string]any) {
	kind, _ := node["type"].(string)
	if !inspirationBlockTypes[kind] {
		return
	}
	content, _ := node["content"].([]any)
	if len(content) > 0 {
		return
	}
	node["content"] = []any{map[string]any{"type": "paragraph"}}
}
