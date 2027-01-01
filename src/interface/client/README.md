# 客户端源码（WP-12）

- `main.js`：浏览器半包的唯一源模板（当前为单个 module/factory；包含 `// >>> wb-client-css:start/end` 标记）。
- `../../client.css`：样式的唯一源文件。
- 根目录 `client.js`：**构建产物**，不要直接编辑。

构建：
```powershell
node scripts/build-client.mjs          # 由 client.css + src/interface/client/main.js 确定性生成 client.js
node scripts/build-client.mjs --check  # 校验漂移
```

改动客户端源码后：升 `CLIENT_BUILD`，运行构建，再用 `node scripts/check-client-build.mjs --write` 重记指纹（按 D3 守卫需要）。

当前状态：已做到源模板化 + 确定性构建与漂移守卫；把单工厂进一步拆成 transport/state/hooks/components/sections 子模块仍为后续工作（不在本轮假称已完成）。
