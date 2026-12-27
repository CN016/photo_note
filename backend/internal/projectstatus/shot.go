package projectstatus

import (
	"encoding/json"
	"strings"
)

// 拍摄完成三态与旧策划执行状态分离；旧状态仍用于策划/执行/复盘流程。
const (
	// ShotUnfinished 表示没有任何有效照片完成，或空脚本且没有手动完成标记。
	ShotUnfinished = "unfinished"
	// ShotInProgress 表示部分照片已完成但全脚本尚未完成。
	ShotInProgress = "in_progress"
	// ShotCompleted 表示全部照片已完成，或项目级手动全部完成勾选已启用。
	ShotCompleted = "completed"
)

// ShotSummary 是正文图片完成标记和项目级勾选共同决定的拍摄进度。
// Total 为脚本可浏览图片数（含重复引用），ActualDone 为只统计 shotCompleted 的数量，
// Done 为用于卡片的有效完成数：手动全部完成时等于 Total。
type ShotSummary struct {
	Total      int
	ActualDone int
	Done       int
	Status     string
}

// CalculateShot 从已保存的 Tiptap 文档计算拍摄完成情况。
// 只统计灵感图引用和图片类型的项目附件，规则与前端脚本提取一致；非法文档按空脚本处理。
func CalculateShot(document []byte, override bool) ShotSummary {
	var root any
	total, actualDone := 0, 0
	if json.Unmarshal(document, &root) == nil {
		total, actualDone = countShotImages(root)
	}
	if override {
		return ShotSummary{Total: total, ActualDone: actualDone, Done: total, Status: ShotCompleted}
	}
	done := actualDone
	status := ShotUnfinished
	if total > 0 && done == total {
		status = ShotCompleted
	} else if done > 0 {
		status = ShotInProgress
	}
	return ShotSummary{Total: total, ActualDone: actualDone, Done: done, Status: status}
}

// countShotImages 递归遍历内容树，仅统计可参与脚本的图片节点。
func countShotImages(value any) (int, int) {
	node, ok := value.(map[string]any)
	if !ok {
		return 0, 0
	}
	total, done := 0, 0
	kind, _ := node["type"].(string)
	attrs, _ := node["attrs"].(map[string]any)
	isImage := false
	switch kind {
	case "inspirationImage":
		source, _ := attrs["src"].(string)
		isImage = strings.HasPrefix(source, "inspiration://") && len(source) > len("inspiration://")
	case "projectAttachment":
		contentType, _ := attrs["contentType"].(string)
		storeKey, _ := attrs["storekey"].(string)
		isImage = strings.HasPrefix(contentType, "image/") && storeKey != ""
	}
	if isImage {
		total++
		if completed, _ := attrs["shotCompleted"].(bool); completed {
			done++
		}
	}
	if children, ok := node["content"].([]any); ok {
		for _, child := range children {
			childTotal, childDone := countShotImages(child)
			total += childTotal
			done += childDone
		}
	}
	return total, done
}
