-- =============================================================================
-- ElectroGrad 增量迁移 0020：数据库侧出网取页 RPC（绕开 Edge Function 运行时受限链路）
-- 原则：
--   * 不改动任何既有业务表结构、既有数据、RLS 策略；只新增一个后端 RPC；
--   * 幂等：create or replace；grant 重复执行无害；
--   * 可回滚（仅在确需回退时）：
--       drop function if exists public.eg_fetch_html(text, integer);
--
-- 背景（2026-12-29 实测证据）：
--   * 数据库服务器（同项目区域）经 pg_net 直连研招网五个栏目 / 国家线页，
--     status_code=200，无 timed_out、无 error_msg；
--   * 同一项目的 Deno Edge Function 运行时抓取研招网时，五个来源全部
--     「The signal has been aborted」，school-notices 仅个别 .edu.cn 复现，
--     属 Deno 运行时到部分国内站点的链路问题，而非鉴权 / 权限 / 代码解析。
--   * 因此把「取页面 HTML」这一一步出网迁到已验证可达的数据库 pg_net 通道：
--     Edge Function 仍负责解析、去重、入库与权限边界（service_role 写业务表），
--     出网出口走数据库侧。表结构、RLS、service_role 边界保持不变。
--
-- 安全边界：
--   * 函数 security definer，仅执行 GET 出网，不写任何业务表；
--   * 仅允许 http/https 开头 URL；content 截断 200000 字符；
--   * 仅向 service_role 授予执行权；anon / authenticated 不授予；
--   * 调用方为后端采集函数，URL 由代码硬编码官方栏目，不接受前端传入。
-- =============================================================================

create or replace function public.eg_fetch_html(p_url text, p_timeout integer default 15000)
returns jsonb
language plpgsql
security definer
set search_path = public, net, pg_temp
as $$
declare
  req_id bigint;
  resp record;
  v_timeout integer := least(greatest(coalesce(p_timeout, 15000), 3000), 20000);
begin
  if p_url is null or p_url !~ '^https?://' then
    return jsonb_build_object(
      'status_code', 0,
      'content', '',
      'content_type', '',
      'timed_out', false,
      'error_msg', '非法 URL（仅允许 http/https）'
    );
  end if;

  -- 位置参数传 timeout_milliseconds（第 4 参），避免命名参数在 plpgsql 中未生效导致回落到默认 5000ms。
  select net.http_get(p_url, '{}'::jsonb, '{}'::jsonb, v_timeout) into req_id;
  if req_id is null then
    return jsonb_build_object('status_code', 0, 'content', '', 'error_msg', 'pg_net 排队失败');
  end if;

  select net.http_collect_response(req_id, async := false) into resp;

  return jsonb_build_object(
    'status_code', resp.status_code,
    'content', left(coalesce(resp.content, ''), 200000),
    'content_type', coalesce(resp.content_type, ''),
    'timed_out', coalesce(resp.timed_out, false),
    'error_msg', coalesce(resp.error_msg, '')
  );
exception
  when others then
    return jsonb_build_object(
      'status_code', 0,
      'content', '',
      'content_type', '',
      'timed_out', false,
      'error_msg', sqlerrm
    );
end;
$$;

-- 仅后端 service_role 可执行；匿名 / 登录角色不授予。
grant execute on function public.eg_fetch_html(text, integer) to service_role;

-- ============ 复核（执行后在后台 SQL 编辑器跑） ============
-- 函数存在：
--   select proname, pg_get_function_arguments(oid) from pg_proc
--     where proname = 'eg_fetch_html';
-- 执行授权：
--   select grantee, privilege_type from information_schema.routine_privileges
--     where routine_name = 'eg_fetch_html';
-- 经 PostgREST RPC 探活（service_role 调用）：
--   POST /rest/v1/rpc/eg_fetch_html  body {"p_url":"https://yz.chsi.com.cn/kyzx/zsjz/"}
--   期望 status_code=200 且 content 非空。
