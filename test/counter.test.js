/**
 * 克制计算引擎单元测试
 * counter.js 是浏览器全局脚本（无 module.exports），用 node:vm 加载后断言。
 * 运行: npm test
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert');

const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'counter.js'), 'utf8');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

// const 声明的变量不会挂到 sandbox 属性，须通过 vm 上下文表达式取值
const unitMatchScore = vm.runInContext('unitMatchScore', sandbox);
const inferTeamType = vm.runInContext('inferTeamType', sandbox);
const analyzeMatchup = vm.runInContext('analyzeMatchup', sandbox);
const DEFAULT_TEAMTYPE_COUNTERS = vm.runInContext('DEFAULT_TEAMTYPE_COUNTERS', sandbox);

test('兵种克制: 骑→步→弓→骑', () => {
  assert.equal(unitMatchScore('骑兵', '步兵'), 1);
  assert.equal(unitMatchScore('步兵', '弓兵'), 1);
  assert.equal(unitMatchScore('弓兵', '骑兵'), 1);
  assert.equal(unitMatchScore('骑兵', '弓兵'), -1);
  assert.equal(unitMatchScore('骑兵', '骑兵'), 0);
});

test('队伍类型推断', () => {
  assert.equal(inferTeamType([{ unit: '弩兵' }, { unit: '弩兵' }, { unit: '弩兵' }]), '法刀');
  assert.equal(inferTeamType([{ unit: '步兵' }, { unit: '步兵' }, { unit: '弓兵' }]), '蜀步');
  assert.equal(inferTeamType([{ unit: '骑兵' }, { unit: '骑兵' }, { unit: '步兵' }]), '蜀骑');
  assert.equal(inferTeamType([{ unit: '骑兵' }, { unit: '骑兵' }, { unit: '骑兵' }]), '骑兵队');
});

test('综合克制评分在 -100~+100 范围内', () => {
  const r = analyzeMatchup(
    { generals: [{ unit: '步兵' }, { unit: '步兵' }, { unit: '弓兵' }], teamType: '蜀步' },
    { generals: [{ unit: '骑兵' }, { unit: '骑兵' }, { unit: '弓兵' }], teamType: '菜刀' }
  );
  assert.equal(typeof r.score, 'number');
  assert.ok(r.score >= -100 && r.score <= 100, '评分范围应为 -100~+100');
});

test('默认队伍类型克制表完整', () => {
  assert.ok(Array.isArray(DEFAULT_TEAMTYPE_COUNTERS));
  assert.ok(DEFAULT_TEAMTYPE_COUNTERS.length >= 10);
  for (const c of DEFAULT_TEAMTYPE_COUNTERS) {
    assert.ok(c.teamType, '每条克制记录必须有 teamType');
    assert.ok(Array.isArray(c.beats));
    assert.ok(Array.isArray(c.lostBy));
  }
});
