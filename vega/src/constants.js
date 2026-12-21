/**
 * 《借风》共享常量（浏览器与 Node 测试共用）。
 * 所有物理量使用米 / 秒；画面与世界观按游戏可玩性压缩，见 help 面板说明。
 */

export const GAME_VERSION = 1;
export const CODE_PREFIX = 'BW1';

/** 固定物理步长与追帧上限：不同刷新率下物理结果一致。 */
export const FIXED_DT = 1 / 120;
export const MAX_FRAME_DT = 0.1;
export const MAX_STEPS_PER_FRAME = 12;

/** 单局安全上限（秒）；正常对局 2–4 分钟，避免任何死局/无限漂浮。 */
export const MAX_RUN_SECONDS = 300;
/** 从午后到星夜的世界时间（秒）；之后保持夜色。 */
export const DAY_SECONDS = 140;

export const GRAVITY = 9.81;
export const CEILING_Y = 92;

/** 起点与花茎。 */
export const START_X = 10;
export const STALK_HEIGHT = 27;
export const LEFT_EDGE_X = 0.6;

/** 世界风场网格。 */
export const WIND_DX = 0.5;
export const WIND_DY = 0.5;
export const WIND_Y_MAX = CEILING_Y;

/** 高度风层（水平风，正值为向右/顺风）。 */
export const BASE_WIND = {
  low: 1.15,      // y <= 12m：低空顺风
  mid: -1.7,      // 18–28m：中层逆风
  high: 2.25,     // y >= 35m：高空顺风
  lowTop: 12,
  lowSpan: 6,
  midTop: 28,
  highSpan: 7,
};

/** 冠毛开合与湿度。 */
export const CLOSE_RATE = 7.0;       // 1/s，收拢很快
export const CLOUD_WET_RATE = 0.18;  // 1/s，云中沾湿
export const DRY_BASE = 0.035;       // 1/s，夜间/弱光晾干
export const DRY_SUN = 0.13;         // 1/s，晴天晾干
export const MAX_WIND = 5.5;
export const TERRAIN_LIFT = 0.85;    // 迎风坡抬升强度系数

/** 三种种子：不同飞法，数值不影响文章外形。 */
export const SEED_TYPES = [
  {
    id: 0,
    key: 'light',
    name: '轻',
    tip: '身轻，落得慢，被风带得远',
    vtOpen: 0.50,
    vtClosed: 3.45,
    wetOpen: 0.55,
    wetRate: 1.0,
    openRate: 3.4,
  },
  {
    id: 1,
    key: 'beak',
    name: '长喙',
    tip: '长喙稳，落得快，落点更准',
    vtOpen: 0.66,
    vtClosed: 3.90,
    wetOpen: 0.50,
    wetRate: 0.9,
    openRate: 3.6,
  },
  {
    id: 2,
    key: 'wet',
    name: '耐湿',
    tip: '沾了水也能张开，湿润土也能发芽',
    vtOpen: 0.58,
    vtClosed: 3.60,
    wetOpen: 0.12,
    wetRate: 0.35,
    openRate: 3.2,
  },
];

export const MATERIAL_NAMES = {
  loam: '沃土',
  wet: '湿润土',
  rock: '岩坡',
  water: '湖面',
};

/** 落点与气流评分。 */
export const SCORE = {
  loam: 40,
  wetGood: 15,
  wetBad: 5,
  rock: 0,
  water: 0,
  edge: 0,
  germinated: 20,
  airflow: 6,
};

/** 结束后的季节快进时长（秒，真实时间）。 */
export const ENDING_SECONDS = 2.8;
export const ENDING_SECONDS_REDUCED = 0.7;

/** 最多保存的轨迹点 / 花园花朵 / 地图记录数。 */
export const MAX_TRACE_POINTS = 160;
export const MAX_GARDEN = 28;
export const MAX_MAP_RECORDS = 24;

export const GAME_STORAGE_KEY = 'helo-borrowwind-v1';
export const THEME_STORAGE_KEY = 'helo-theme';
