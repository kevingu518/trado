# Trado

台股交易管理系統。核心目標只有一個：**讓績效數字可以被信任**。

多數交易日誌只是記帳；Trado 把重點放在「成交 → 損益 → 風險 → 對帳」整條鏈的正確性：計算有自動化測試、風控在下單前執行、帳務能和券商庫存核對。

## 功能

| 流程 | 功能 |
|---|---|
| 盤前／下單 | 下單前檢查（單筆風險、策略配置、違規進場標記）、價格合理性提醒 |
| 持倉風控 | 停損警示、曝險總覽（持股／族群／現金／beta）、可自訂風險門檻 |
| 記錄 | 交易與加減碼、券商對帳單匯入（自動補入金）、策略分類、盤後日誌 |
| 績效 | TWR 與 XIRR 並列、最大回撤、夏普／Sortino／Calmar、對照基準（加權指數、0050） |
| 帳務 | 現金股利自動入帳（可修改）、現金健檢、持倉與現金對帳、標記「已對帳到某日」 |
| 檢討 | 交易診斷、策略績效、AI 分析（使用者自備金鑰） |

## 架構

```mermaid
flowchart LR
  subgraph Sources[公開資料]
    TWSE[TWSE 收盤價/除權息]
    TPEX[TPEX 收盤價/除權息]
  end
  subgraph Jobs[排程 node-cron]
    J1[每日股價 16:00]
    J2[除權息同步]
    J3[每日快照 16:30]
  end
  subgraph BE[後端 Express + Prisma]
    CALC[計算層<br/>tradeMetrics / EquityService / dividends]
    RISK[風控層<br/>PreTradeCheck / RiskExposure / RiskBudget]
    REC[對帳層<br/>Reconciliation / 現金健檢]
  end
  DB[(PostgreSQL)]
  FE[前端 React + Vite + antd]
  Sources --> Jobs --> DB
  DB <--> CALC
  CALC --> RISK
  CALC --> REC
  BE <--> FE
```

- 前端：React 19、Vite、Ant Design 5。資料流為 Component → Hook → Service → API。
- 後端：Node.js（ESM）、Express、Prisma、PostgreSQL。
- 股價與除權息為公開資料，跨使用者共用快取；使用者資料一律以 `userId` 隔離。

## 如何確保數字可信

- **核心計算是純函式**（`utils/tradeMetrics.js`、`utils/dividends.js`、`utils/reconcile.js`），不碰資料庫，可獨立測試。後端目前 66 個自動化測試。
- **報酬率排除出入金影響**：TWR 把外部資金進出剔除；股利算投資收益，不算入金。
- **除權息處理**：純現金息由帳本入帳、持股用原始價估值；配股、權息維持還原價，避免憑空出現虧損。
- **資料問題會被記錄並修復**：例如空單被當成多單計算、賣出手續費誤扣剩餘持倉成本，都補了測試並以腳本重算舊資料（執行前備份、先列差異）。
- **樣本太短不輸出外推指標**：觀察不足 20 日不給夏普，不足 60 日不給年化報酬。
- **對帳**：貼上券商庫存，持股與現金完全一致才會標記已對帳。

## 已知限制

- 僅支援現股單一帳戶；不含融資融券、槓桿、T+2 交割時差、利息。
- 配股、權息、減資不自動入帳；二代健保補充保費需手動改股利金額。
- 空單的除息補償未處理。
- 上櫃股票的歷史除息資料只能從上線後逐日累積。
- 沒有即時行情與下單串接；目前為單機部署。

## 開發

```bash
# 後端
cd trado_be && npm install && npx prisma migrate deploy && npm test && node index.js

# 前端
cd trado_fe && yarn install && yarn dev
```

環境變數：前端 `VITE_API_URL`、`VITE_GOOGLE_CLIENT_ID`；後端設定請參考 `trado_be/.env`。
