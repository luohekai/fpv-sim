# Web FPV Drone Flight Simulator / 純網頁 5 吋 FPV 穿越機飛行模擬器

- **線上直接遊玩（Google Chrome HTTPS）**：https://luohekai.github.io/fpv-sim/
- **單一離線 HTML 下載**：[`dist/fpv-simulator-standalone.html`](https://luohekai.github.io/fpv-sim/dist/fpv-simulator-standalone.html)（右鍵另存即可雙擊離線開啟）

## 功能特色
- **1:1 逢甲大學（FCU）校園自由飛行 + AeroPark 8 門競速賽道**：
  - 逢甲大學 1:1 模型（`assets/models/fcu_campus.glb`）由 **Blender 4.0** 依開放圖資建置，包含共善樓（Virtuosi Hall，可穿飛 18m×8.2m 挑高廊道）、人言大樓、忠勤樓、科學與航太館、圖書館、工學館中庭、商學大樓、學思樓、體育館與 400m 綜合運動場。
  - 提供 **6 個碰撞安全起飛點**：`綜合運動場`、`正門・榕榕大道`、`噴水池・人言廣場`、`水湳・共善樓`、`科航館・圖書館`、`體育館・學思園`。
  - 支援切換 **AeroPark 穿越賽道** 進行 3 圈計時穿門賽。
- **4 段介面字體縮放（預設 `適中 / 18px`）**：
  - 右上角 **A+ 快捷按鈕**可一鍵循環切換：`標準 (16px)` → `適中 (18px)` → `大 (20px)` → `特大 (22px)`；也可在「設定 → 介面顯示與字體」直接指定，並自動儲存偏好。
  - 設定抽屜可切換顯示或隱藏 **校園建築名稱標籤**；觸控行動裝置無既有偏好時自動預設 `中 (Medium)` 畫質以維持流暢度。
- **四種攝影機視角（含自由漫遊 `ROAM`）**：
  - 按 `C` 或點擊 HUD「視角」按鈕依序切換：`FPV` → `CHASE` → `LOS` → `ROAM`。
  - **`ROAM` 自由漫遊操作**：
    - 滑鼠左鍵拖曳 / 單指拖曳：旋轉視角（Yaw / Pitch）
    - `W / S`、`↑ / ↓`：前後移動；`A / D`、`← / →`：左右平移
    - `E / Q`：上升 / 下降；按住 `Shift`：加速漫遊
    - 滑鼠滾輪：即時調整漫遊移動速度倍率（`0.3×` – `4.0×`）
    - 也可使用虛擬雙搖桿或實體遙控器搖桿漫遊；OSD 即時顯示最近校園地標距離
    - 按 `Space`（或硬體解鎖）自動安全返回 `FPV` 視角
- **瀏覽器多協定遙控器支援**：
  - **Gamepad API**（跨瀏覽器預設：RadioMaster Pocket / EdgeTX USB HID、OS 系統藍牙配對之 ELRS BLE Joystick、USB PPM/SBUS 加密狗、Xbox/PS 手把）
  - **WebHID API**（Chrome 直讀 EdgeTX Classic 11-bit 報表）
  - **Web Serial API**（Chrome 直讀 ELRS / Crossfire **CRSF** `420000` baud 與 **SBUS** `100000` baud 實體接收機）
  - **鍵盤 + 螢幕虛擬雙搖桿**（免器材即開即飛：`W/S/A/D`、`方向鍵`、`Space` 解鎖、`R` 重置、`C` 視角、`M` 模式）
- **1000 Hz 固定步長 6DOF 物理核心**：5 吋 6S 花飛機（650g，約 9:1 推重比）、馬達加減速延遲、洗槳抖動、6S 壓降、可調**阻尼感（預設 25%）**、Actual / Betaflight Rates、Acro / Angle / Horizon / Airmode。
- **繁體中文 / English 雙語即時切換**、8 步驟互動校正精靈（含 RadioMaster Pocket 即時追蹤圖）、Web Audio 四馬達動態合成音效。

## Blender 4.0 3D 校園模型重建流程
需本機安裝 Blender 4.0+ 與 Node.js，從 `src/world/fcuCampusData.js` 單一座標來源輸出 `assets/models/fcu_campus.glb`：
```bash
blender --background --python scripts/blender_build_fcu.py
```

## 本機開發指令
```bash
npm run dev              # 啟動本機靜態伺服器 (http://localhost:5173)
npm test                 # 執行物理、輸入與 FCU 地景 / GLB 單元測試
npm run build            # 驗證 ES Module 匯入與匯出並複製 assets/
npm run build:standalone # 打包單一離線 HTML 檔（內嵌 Three.js addons 與 GLB）
```

## 圖資來源與授權說明
| 來源 | 授權 | 用途 |
| --- | --- | --- |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL 1.0 | 校園周邊道路（文華路、逢甲路、逢大路、西安街、凱旋路）與街區配置 |
| 內政部國土測繪中心（NLSC）開放資料 | OGDL-Taiwan-1.0 | 參考座標基準（WGS84 / TWD97，原點 `24.17945°N, 120.64965°E`） |
| 逢甲大學公開校園資料 | 公開參考資訊 | 建築配置與中英文地標名稱 |
| Google Maps 3D Tiles | **未使用 / 未擷取** | 本專案嚴格遵守服務條款，所有 3D 幾何皆由 Blender 4.0 依開放圖資程序化 1:1 建置 |

詳細模型座標對應與授權說明請參閱 [`assets/models/ATTRIBUTION.md`](assets/models/ATTRIBUTION.md)。
