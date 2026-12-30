-- /api/health が、DB につながるかを確かめるための関数。表には触れず、true だけを返す
create function public.health_check() returns boolean
  language sql stable set search_path = ''
  as $$ select true $$;

-- 未ログイン(anon)で呼べるようにする
grant execute on function public.health_check() to anon;
-- わざと書き換え
