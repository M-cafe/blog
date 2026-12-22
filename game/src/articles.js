/**
 * 8 篇文章的公开元数据（按站点时间倒序，id 0..7，与 contract.md 的 site.posts 顺序一致）。
 * 只用于 ?seed=0..7 的种子标本外形与“回读旧文”链接，不复制文章正文。
 * 外形对应 proposals 3.1：日志=直线，电路类=电阻折线，数学类=正弦弧线，测试=空心圆。
 */

export const ARTICLES = [
  {
    id: 0,
    title: '每日待办-10月末',
    url: '/blog/2025/10/24/待办事项-3月/',
    category: '日志',
    shape: 'straight',
  },
  {
    id: 1,
    title: '每日已办',
    url: '/blog/2025/10/24/每日已办/',
    category: '日志',
    shape: 'straight',
  },
  {
    id: 2,
    title: '电路题目合集1',
    url: '/blog/2025/05/16/电路题目合集1/',
    category: '电路知识',
    shape: 'resistor',
  },
  {
    id: 3,
    title: '电路中的常用方法-回路电流法',
    url: '/blog/2025/02/24/电路中的常用方法-回路电流法/',
    category: '电路知识',
    shape: 'resistor',
  },
  {
    id: 4,
    title: '有意义的题目-电路叠加定理篇',
    url: '/blog/2025/02/23/有意义的题目-电路叠加定理/',
    category: '电路真题',
    shape: 'resistor',
  },
  {
    id: 5,
    title: '经常忘记的三角函数知识',
    url: '/blog/2025/02/23/经常忘记的三角函数知识/',
    category: '数学基础',
    shape: 'sine',
  },
  {
    id: 6,
    title: 'test',
    url: '/blog/2025/02/23/test/',
    category: '测试',
    shape: 'circle',
  },
  {
    id: 7,
    title: '我的第一篇博客',
    url: '/blog/2025/02/22/我的第一篇博客/',
    category: '日志',
    shape: 'straight',
  },
];

export const SHAPE_NAMES = {
  straight: '直线冠毛',
  resistor: '电阻折线冠毛',
  sine: '正弦弧线冠毛',
  circle: '空心圆冠毛',
};

export function getArticle(id) {
  const index = Number.isInteger(id) ? id : -1;
  return index >= 0 && index < ARTICLES.length ? ARTICLES[index] : null;
}

/** 没有 ?seed 时，按地图编号稳定地挑一篇文章做标本，保证回读链接存在。 */
export function defaultArticleId(mapId) {
  const n = mapId >>> 0;
  return ((n ^ (n >>> 8) ^ (n >>> 16)) >>> 0) % ARTICLES.length;
}
