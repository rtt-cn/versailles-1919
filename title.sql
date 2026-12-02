-- 凡尔赛 1919 模块注册
-- 在 server 主库（默认 server/db，可用环境变量 DATABASE 覆盖）执行一次，然后重启 server
insert or ignore into titles ( title_id, title_name, bgg, is_symmetric )
values ( 'versailles-1919', '凡尔赛 1919', 0, 0 );
