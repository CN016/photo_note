-- 仅供 Windows 主机在隔离联调库使用，先执行 20261022_tenant_browser_fixture.sql。
-- 不启动与交付无关的灵感图推理进程。配置解析仍然要求各路径符合宿主绝对路径格式。
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'tenant_test' OR NOT EXISTS (
        SELECT 1 FROM app_configs WHERE orgid=-1 AND config_key='http.listen_addr' AND config_value='127.0.0.1:18090'
    ) THEN
        RAISE EXCEPTION '仅允许本机独立交付测试库';
    END IF;
END;
$$;
UPDATE app_configs SET config_value = (config_value::jsonb || jsonb_build_object(
    'enabled', false, 'python_path', 'C:/test-only/python.exe', 'script_path', 'C:/test-only/server.py',
    'model_path', 'C:/test-only/vision.onnx', 'tag_model_path', 'C:/test-only/tags.onnx',
    'tag_embeddings_path', 'C:/test-only/tags.npz', 'socket_path', 'C:/test-only/ai.sock'
))::text, updated_at = CURRENT_TIMESTAMP
WHERE orgid=-1 AND config_key='inspirations.processing';
COMMIT;
