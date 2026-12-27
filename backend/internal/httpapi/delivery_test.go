package httpapi

import (
	"encoding/base64"
	"strings"
	"testing"
)

// TestDeliveryAccessCodeHeader 验证 UTF-8 访问码、旧版请求头、账号认证互不混淆及异常字节拒绝。
func TestDeliveryAccessCodeHeader(t *testing.T) {
	for _, text := range []string{"访问码 示例", "0123", strings.Repeat("景", 64)} {
		v, err := deliveryAccessCode("DeliveryCode "+base64.StdEncoding.EncodeToString([]byte(text)), "legacy")
		if err != nil || v != text {
			t.Fatal("UTF-8 访问码解析失败")
		}
	}
	for _, header := range []string{"", "Bearer test-account"} {
		v, err := deliveryAccessCode(header, "legacy")
		if err != nil || v != "legacy" {
			t.Fatal("旧版访问码解析失败")
		}
	}
	for _, value := range []string{"", "***", "/w==", base64.StdEncoding.EncodeToString([]byte(strings.Repeat("字", 65)))} {
		if _, err := deliveryAccessCode("DeliveryCode "+value, "legacy"); err == nil {
			t.Fatal("非法访问码不得回退到另一请求头")
		}
	}
}
