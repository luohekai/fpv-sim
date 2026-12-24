# Web FPV Drone Flight Simulator / 純網頁 5 吋 FPV 穿越機飛行模擬器

- **線上直接遊玩（Google Chrome HTTPS）**：https://luohekai.github.io/fpv-sim/
- **單一離線 HTML 下載**：[`dist/fpv-simulator-standalone.html`](https://luohekai.github.io/fpv-sim/dist/fpv-simulator-standalone.html)（右鍵另存即可雙擊離線開啟）

## 功能特色
- **瀏覽器多協定遙控器支援**：
  - **Gamepad API**（跨瀏覽器預設：RadioMaster Pocket / EdgeTX USB HID、OS 系統藍牙配對之 ELRS BLE Joystick、USB PPM/SBUS 加密狗、Xbox/PS 手把）
  - **WebHID API**（Chrome 直讀 EdgeTX Classic 11-bit 報表）
  - **Web Serial API**（Chrome 直讀 ELRS / Crossfire **CRSF** `420000` baud 與 **SBUS** `100000` baud 實體接收機）
  - **鍵盤 + 螢幕虛擬雙搖桿**（免器材即開即飛：`W/S/A/D`、`方向鍵`、`Space` 解鎖、`R` 重置、`C` 視角、`M` 模式）
- **1000 Hz 固定步長 6DOF 物理核心**：5 吋 6S 花飛機（650g，約 9:1 推重比）、馬達加減速延遲、洗槳抖動、6S 壓降、可調**阻尼感（預設 25%）**、Actual / Betaflight Rates、Acro / Angle / Horizon / Airmode。
- **繁體中文 / English 雙語即時切換**、8 步驟互動校正精靈、3D 訓練場與 8 門計時賽道、Web Audio 四馬達動態合成音效。

## 本機開發指令
```bash
npm run dev              # 啟動本機靜態伺服器 (http://localhost:5173)
npm test                 # 執行物理與輸入層單元測試 (18 項)
npm run build            # 驗證所有 ES Module 匯入與匯出
npm run build:standalone # 打包單一離線 HTML 檔
```
