# RoomGap

天津科技大学空闲教室静态查询站（非学校官方服务；无已记录占用不代表实际开放）。

```bash
node scripts/build-site.mjs
node scripts/serve-site.mjs
```

开发校验命令见 `package.json`（`npm run lint`、`npm test`、`npm run test:runner`、`npm run test:web`）。外部数据语义与教务接口 caveats 见 [docs/data-format.md](docs/data-format.md)。
