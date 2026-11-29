BEGIN;

-- AI 拍摄策划复用同一套文本 AI 接入配置，并在系统配置中增加独立开关和可选模型。
UPDATE app_configs SET description = '策划文本 AI 完整 HTTPS chat/completions 接口地址；复盘分析和 AI 拍摄策划共用', updated_at = CURRENT_TIMESTAMP WHERE config_key = 'projects.ai.endpoint';
UPDATE app_configs SET description = '策划文本 AI 默认模型；AI 拍摄策划未单独指定模型时复用', updated_at = CURRENT_TIMESTAMP WHERE config_key = 'projects.ai.model';
UPDATE app_configs SET description = '策划文本 AI 私有 API 密钥；复盘分析和 AI 拍摄策划共用', updated_at = CURRENT_TIMESTAMP WHERE config_key = 'projects.ai.api_key';
UPDATE app_configs SET description = '策划文本 AI 超时秒数，范围 5 至 60；复盘分析和 AI 拍摄策划共用', updated_at = CURRENT_TIMESTAMP WHERE config_key = 'projects.ai.timeout_seconds';
UPDATE app_configs SET description = '当前进程文本 AI 请求并发上限，范围 1 至 8；复盘分析和 AI 拍摄策划共用', updated_at = CURRENT_TIMESTAMP WHERE config_key = 'projects.ai.max_concurrent';

-- AI 拍摄策划默认开启；关闭后仍会生成规则基线，不影响复盘分析和其它 AI 能力。
INSERT INTO app_configs (business_id,orgid,config_key,config_value,description,is_public,is_secret) VALUES
    ('f42c9010-a389-4e0c-a001-000000000011',-1,'projects.ai.shoot_plan_enabled','true','是否允许 AI 增强拍摄策划生成；false 时只返回规则基线，不影响复盘分析',false,false),
    ('f42c9010-a389-4e0c-a001-000000000012',-1,'projects.ai.shoot_plan_model','','AI 拍摄策划专用模型名称；空字符串表示复用 projects.ai.model',false,false)
ON CONFLICT (config_key) DO UPDATE SET
    is_public = false,
    is_secret = app_configs.is_secret OR EXCLUDED.is_secret,
    updated_at = CURRENT_TIMESTAMP;

COMMIT;
