import { describe, expect, it } from 'vitest';
import { buildPrompt, IP_IDS } from '../shared/ipRules';

describe('Minimal upload-first caption rules', () => {
  it.each(IP_IDS)('%s never asks for plot completion, including when no source text is available', ip => {
    const prompt = buildPrompt({ ip, episode:null, topic:'待识别作品', scene:'life', platform:'抖音', notes:'', transcript:null });
    expect(prompt).toContain('不设剧情完整性关卡');
    expect(prompt).toContain('needsInfo必须为false');
    expect(prompt).toContain('信息少就写短一点');
    expect(prompt).not.toContain('needsInfo=true');
    expect(prompt).not.toContain('title/body/tags留空');
  });
  it('accepts recognizable kitchen vocabulary without notes, scene description or Chinese translations', () => {
    const prompt = buildPrompt({ ip:'jinguo', episode:null, topic:'厨房用品', scene:'life', platform:'抖音', notes:'', transcript:'This is a kettle. This is a rolling pin. This is a toaster. This is a grater. This is a spatula. This is a dish drainer.' });
    expect(prompt).toContain('必须needsInfo=false并生成文案');
    expect(prompt).toContain('不要求额外场景说明、中文翻译');
    expect(prompt).toContain('重复“This is a …”介绍物品的词汇清单就是完整教学内容');
    expect(prompt).toContain('不得将清晰词汇清单标记为缺少教学场景');
    expect(prompt).not.toContain('金果需明确本期教学场景');
  });
  it('accepts panda story evidence inside dialogue without forcing a separate scene description', () => {
    const prompt = buildPrompt({ ip:'panda', episode:null, topic:'滥竽充数', scene:'life', platform:'抖音', notes:'', transcript:'南郭先生不会吹，却混在乐队里。大王要求一个一个吹，他偷偷溜走了。' });
    expect(prompt).toContain('配音台词本身就是剧情资料');
    expect(prompt).toContain('必须needsInfo=false并写成稿');
    expect(prompt).toContain('不把这些缺项当成资料不足');
    expect(prompt).toContain('正文必须严格三段');
  });
  it('does not require character identities or a complete story when a teaching point is clear', () => {
    const prompt = buildPrompt({ ip:'thirdstreet', episode:null, topic:'真实教学短语', scene:'life', platform:'Instagram', notes:'', transcript:'A clearly spoken phrase and its actual context.' });
    expect(prompt).toContain('角色姓名、数量、完整故事冲突和期数不是必填资料');
    expect(prompt).toContain('若只有教学词句');
    expect(prompt).toContain('不编造画面或故事');
    expect(prompt).toContain('无期数则写 AI Pet Mini-Series |');
  });
  it('does not turn unknown panda metadata into a forced episode or guessed idiom', () => {
    const prompt = buildPrompt({ ip:'panda', episode:null, topic:'待识别作品', scene:'life', platform:'抖音', notes:'故事内容明确，但没有期数或明确成语名称。', transcript:null });
    expect(prompt).toContain('期数、成语名或英文教学点缺失都不阻挡中文故事生成');
    expect(prompt).toContain('熊猫夫子带你看这个故事：');
    expect(prompt).not.toContain('课堂·第N期');
  });
});
