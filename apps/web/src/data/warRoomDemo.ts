import type { MapCustomersResponse } from '../lib/customerMap';

/**
 * 示例数据（仅在用户主动点击「查看示例数据」时使用）。
 *
 * 为什么需要：新部署的库里可能一套房屋都还没写坐标，地图打开就是空的；
 * 用一个**明确标注为示例**的数据集演示交互（阶段色、聚合、飞线、卡片），
 * 比放一张空白地图更容易判断「功能是不是好的」。
 *
 * 数据全部是编造的：手机号使用 138000000xx 段，小区名只用于示意，
 * 不来自任何真实客户，也不参与业务写操作。示例数据**绝不自动加载**。
 */
const DEMO_ROWS: Array<[string, string, string, string, string, number, number, string, string]> = [
  // 客户名, 小区, 地址, 项目名, 阶段, 经度, 纬度, 下一步, 手机尾号
  ['李明', '西溪诚园', '文一西路 998 号 12-1-1602', '西溪诚园 140㎡ 全屋智能', 'design', 120.0521, 30.2802, '周三前把方案第 4 页灯光回路改完', '01'],
  ['王倩', '未来科技城', '仓前街道海曙路 88 号', '海曙路三居全屋方案', 'visit', 120.0031, 30.2791, '确认周六上午到店体验', '02'],
  ['陈建国', '良渚文化村', '良渚街道玉鸟路 18 号', '良渚排屋智能改造', 'deal', 120.0124, 30.3844, '报价已定稿，等客户回执', '03'],
  ['赵敏', '江南之星', '滨江区江陵路 1250 号', '滨江江南之星 120㎡', 'engineering', 120.2126, 30.2065, '周五水电交底，带点位图', '04'],
  ['周涛', '申花壹号院', '拱墅区丰潭路 380 号', '申花壹号院大平层', 'acceptance', 120.1072, 30.3138, '验收前补齐安装调试记录', '05'],
  ['吴雅', '钱江新城', '上城区富春路 701 号', '钱江新城江景房', 'aftercare', 120.2119, 30.2451, '回访：玄关面板偶发离线', '06'],
  ['徐磊', '三墩颐景园', '西湖区三墩镇灯彩街 66 号', '三墩三居基础智能化', 'intake', 120.0702, 30.3244, '还没建档，先补需求与预算', '07'],
  ['孙丽', '闲林山水', '余杭区闲林街道良睦路 199 号', '闲林山水叠排', 'invite', 119.9821, 30.2453, '邀约到店看样板间', '08'],
  ['马超', '临平新城', '临平区南苑街道世纪大道 1 号', '临平新城四居', 'design', 120.2992, 30.4192, '方案第 6 页影音室要补设备', '09'],
  ['胡静', '城西银泰城', '拱墅区丰潭路 380 号银泰城', '城西银泰公寓', 'deal', 120.1031, 30.3071, '客户在比价，准备二次讲解', '10'],
  ['郭强', '老余杭南湖', '余杭区南湖路 45 号', '南湖自建房全屋', 'engineering', 119.9654, 30.2621, '下周一进场布线', '11'],
  ['林雪', '之江九里', '西湖区之江路 1299 号', '之江九里洋房', 'visit', 120.1201, 30.1782, '到店前先发一份需求清单', '12'],
  ['何伟', '金沙湖', '钱塘区下沙街道金沙大道 600 号', '金沙湖三居', 'acceptance', 120.3302, 30.3064, '验收结论待客户签字', '13'],
  ['高媛', '湘湖壹号', '萧山区湘湖路 336 号', '湘湖壹号别墅', 'design', 120.2301, 30.1502, '别墅三层网络覆盖要重算', '14'],
  ['罗成', '瓶窑老街', '余杭区瓶窑镇苕溪路 12 号', '瓶窑老宅改造', 'invite', 119.9412, 30.3812, '老宅结构限制多，先约现场', '15'],
  ['梁静', '滨江金茂府', '滨江区滨盛路 1508 号', '滨江金茂府 160㎡', 'engineering', 120.2202, 30.2231, '本周完成面板安装', '16'],
];

const items: MapCustomersResponse['items'] = DEMO_ROWS.map((row, index) => {
  const [name, community, address, project, stage, longitude, latitude, nextAction, tail] = row;
  return {
    pointId: `house:demo-house-${index + 1}`,
    source: 'house',
    customerId: `demo-customer-${index + 1}`,
    customerName: name,
    phone: `138000000${tail}`,
    houseId: `demo-house-${index + 1}`,
    houseName: index % 3 === 0 ? '自住' : '',
    community,
    address,
    longitude,
    latitude,
    projectId: `demo-project-${index + 1}`,
    projectName: project,
    stageCode: stage,
    stageName: null,
    nextAction,
  };
});

/** 两条无房屋项目的项目级点：用来演示「项目级坐标」与房屋点在同一个地图上 */
const projectItems: MapCustomersResponse['projectItems'] = [
  {
    pointId: 'project:demo-project-extra-1',
    source: 'project',
    customerId: 'demo-customer-extra-1',
    customerName: '许文',
    phone: '13800000021',
    houseId: null,
    houseName: '',
    community: '云栖小镇',
    address: '',
    longitude: 120.0881,
    latitude: 30.1327,
    projectId: 'demo-project-extra-1',
    projectName: '云栖办公区智能改造',
    stageCode: 'design',
    stageName: null,
    nextAction: '确认办公区网络与门禁点位',
  },
  {
    pointId: 'project:demo-project-extra-2',
    source: 'project',
    customerId: 'demo-customer-extra-2',
    customerName: '范晨',
    phone: '13800000022',
    houseId: null,
    houseName: '',
    community: '青山湖科技城',
    address: '',
    longitude: 119.8224,
    latitude: 30.2458,
    projectId: 'demo-project-extra-2',
    projectName: '青山湖样板间',
    stageCode: 'visit',
    stageName: null,
    nextAction: '约客户到样板间体验',
  },
];

export const DEMO_MAP_CUSTOMERS: MapCustomersResponse = {
  items,
  projectItems,
  located: items.length,
  unlocated: 6,
  total: items.length + 6,
  projectsTotal: items.length + projectItems.length + 4,
  projectsLocated: items.length + projectItems.length,
  projectsUnlocated: 4,
};
