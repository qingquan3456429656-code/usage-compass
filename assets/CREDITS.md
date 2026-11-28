# 素材出处（全部为公有领域）

用量罗盘的「科幻 / 仙侠 / 西幻」三套氛围背景，取自公有领域的绘画与天文影像，离线合成为
8 秒无缝循环视频（`assets/ambient-*.mp4`）。没有使用任何需要授权或署名的商业素材。

| 皮肤 | 素材 | 来源 | 许可 |
| --- | --- | --- | --- |
| 仙侠 | 王希孟《千里江山图》局部（北宋，1113 年，故宫博物院藏） | Wikimedia Commons，`File:1c Wang Ximeng. A Thousand Li of Rivers and Mountains...` | 公有领域（作者逝世逾 100 年） |
| 科幻 | 詹姆斯·韦布空间望远镜「宇宙悬崖」（Carina 星云 NGC 3324） | NASA / ESA / CSA / STScI，`images-assets.nasa.gov/image/carina_nebula/` | 公有领域（NASA 影像政策，可商用） |
| 西幻 | 卡斯帕·大卫·弗里德里希《橡树林中的修道院》（1809–1810，柏林老国家美术馆） | Google Art Project / Wikimedia Commons | 公有领域（作者逝世逾 100 年） |

## 处理方式

`tools/gen-ambient-art.py` 把原图按皮肤调色，做缓慢推拉/横移（正弦周期，首尾相接），
叠加程序化雾带、浮尘/余烬、暗角与 3.5% 胶片颗粒，输出 640×432@24fps 的 H.264 循环，
再用 ffmpeg 编码（`-crf 23 -pix_fmt yuv420p -movflags +faststart`）。

## 背景音乐

`tools/gen-ambient-music.py` 用 numpy 纯合成，不含任何采样或第三方音频：
仙侠为五声音阶拨弦 + drone，科幻为深空 pad + 脉冲 + 钟声泛音，西幻为竖琴琶音 + 弦垫 + 远钟；
48 秒循环，末尾 4 秒交叉淡化，ffmpeg 混响后编码为 AAC（`assets/bgm-*.m4a`）。
