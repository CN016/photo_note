BEGIN;

-- 拍摄完成态与策划执行状态分开保存；旧项目没有逐张完成标记，默认未完成。
ALTER TABLE projects
  ADD COLUMN shot_override boolean NOT NULL DEFAULT false,
  ADD COLUMN shot_status varchar(16) NOT NULL DEFAULT 'unfinished',
  ADD COLUMN shot_total integer NOT NULL DEFAULT 0,
  ADD COLUMN shot_done integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN projects.shot_override IS '项目卡片左下角手动全部完成勾选；取消时按照片实际完成数重算三态';
COMMENT ON COLUMN projects.shot_status IS '拍摄完成三态：unfinished 未完成、in_progress 进行中、completed 已完成；与旧策划执行状态 status 独立';
COMMENT ON COLUMN projects.shot_total IS '项目正文脚本可浏览图片总数（灵感图引用与图片附件，含重复引用），列表无需加载正文';
COMMENT ON COLUMN projects.shot_done IS '项目有效完成图片数；手动全部完成时等于 shot_total，否则为 shotCompleted 实际完成数';
COMMENT ON COLUMN projects.document IS '策划正文 ProseMirror JSON；图片节点 shotCompleted 保存逐张实际完成标记';

CREATE INDEX IF NOT EXISTS ix_projects_user_shot_status ON projects (user_id, shot_status) WHERE deleted_at IS NULL;

-- 回填已有项目：递归展开 ProseMirror 的 content 数组，只统计可进入脚本的图片节点（有效灵感图引用与图片附件），
-- 读取已有 attrs.shotCompleted 实际完成标记；规则与 Go 的 projectstatus.CalculateShot 保持一致。
-- 没有任何图片的旧项目保持默认 0/0 未完成；新客户端保存正文或调用完成接口时会再次同步这些统计列。
WITH RECURSIVE project_nodes AS (
  SELECT p.id AS project_id, node.value AS node
  FROM projects AS p
  CROSS JOIN LATERAL jsonb_array_elements(p.document->'content') AS node(value)
  WHERE jsonb_typeof(p.document->'content') = 'array'
  UNION ALL
  SELECT project_nodes.project_id, child.value AS node
  FROM project_nodes
  CROSS JOIN LATERAL jsonb_array_elements(project_nodes.node->'content') AS child(value)
  WHERE jsonb_typeof(project_nodes.node->'content') = 'array'
),
project_counts AS (
  SELECT
    project_nodes.project_id,
    count(*) AS total,
    count(*) FILTER (WHERE project_nodes.node->'attrs'->'shotCompleted' = 'true'::jsonb) AS done
  FROM project_nodes
  WHERE (
    project_nodes.node->>'type' = 'inspirationImage'
    AND project_nodes.node->'attrs'->>'src' LIKE 'inspiration://%'
    AND length(project_nodes.node->'attrs'->>'src') > length('inspiration://')
  ) OR (
    project_nodes.node->>'type' = 'projectAttachment'
    AND project_nodes.node->'attrs'->>'contentType' LIKE 'image/%'
    AND coalesce(project_nodes.node->'attrs'->>'storekey', '') <> ''
  )
  GROUP BY project_nodes.project_id
)
UPDATE projects AS p
SET shot_total = project_counts.total,
    shot_done = project_counts.done,
    shot_status = CASE
      WHEN project_counts.done = project_counts.total THEN 'completed'
      WHEN project_counts.done > 0 THEN 'in_progress'
      ELSE 'unfinished'
    END
FROM project_counts
WHERE p.id = project_counts.project_id AND p.deleted_at IS NULL;

COMMIT;
