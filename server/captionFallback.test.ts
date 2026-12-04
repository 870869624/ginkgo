import { describe, expect, it } from "vitest";
import { basicCaption } from "../shared/captionFallback";
import { IP_IDS, PLATFORMS } from "../shared/ipRules";
import { captionResultSchema, normalizeCaption } from "./captionHelpers";

const cases = IP_IDS.flatMap(ip => PLATFORMS.map(platform => ({ ip, platform })));
const topics = {
  panda: "亡羊补牢",
  jinguo: "厨房用品",
  thirdstreet: "Everyday English",
};
const unknownTopics = [
  "", "   ", "unknown", " UNKNOWN ", "null", " NULL ", "undefined",
  "待识别作品", "待识别", "未知", "未知主题", "主题待识别", "成语", "本期成语", "《待识别作品》",
];
const placeholder = /null|undefined|unknown|待识别|未知主题|第\s*(?:0|N)\s*期|\bEP\s*(?:0+|xx)\b/i;
const summary = "基础文案（仅按IP/已确认主题生成，未描述视频专属情节）";
const warnings = ["已生成可直接使用的基础文案；可自行编辑。"];
const textOf = (caption: ReturnType<typeof basicCaption>) =>
  [caption.title, caption.body, ...caption.tags, caption.summary, ...caption.warnings].join("\n");

function work(ip: string, platform: string, topic = "", episode: number | null = null) {
  return { ip, platform, topic, episode, scene: "life" };
}

describe("basicCaption: immediately usable copy without story evidence", () => {
  it.each(cases)("returns valid ready copy for $ip / $platform", ({ ip, platform }) => {
    const caption = basicCaption(work(ip, platform));
    const ready: false = caption.needsInfo;
    expect(ready).toBe(false);
    expect(caption.title.trim()).not.toBe("");
    expect(caption.body.trim()).not.toBe("");
    expect(caption.title.length).toBeLessThan(120);
    expect(caption.body.length).toBeLessThan(250);
    expect(caption.tags.length).toBeGreaterThanOrEqual(4);
    expect(caption.tags.every(tag => !!tag && !tag.startsWith("#"))).toBe(true);
    expect(caption.summary).toBe(summary);
    expect(caption.warnings).toEqual(warnings);
    expect(captionResultSchema.parse(caption)).toEqual(caption);
    expect(textOf(caption)).not.toMatch(placeholder);
    expect(textOf(caption)).not.toMatch(/补充|缺剧情|资料不足|待审核/);
  });

  it.each(cases)("normalizes unknown topics without guessing for $ip / $platform", ({ ip, platform }) => {
    const expected = basicCaption(work(ip, platform));
    for (const topic of unknownTopics) {
      const caption = basicCaption(work(ip, platform, topic));
      expect(caption, topic).toEqual(expected);
      expect(textOf(caption), topic).not.toMatch(placeholder);
      expect(caption.title + caption.body, topic).not.toMatch(/《|》|亡羊补牢|鹬蚌相争|守株待兔|滥竽充数/);
    }
  });

  it.each(cases)("preserves confirmed topic and supplied episode for $ip / $platform", ({ ip, platform }) => {
    for (const episode of [1, 8, 123]) {
      const topic = topics[ip];
      const caption = basicCaption(work(ip, platform, `《${topic}》`, episode));
      expect(caption.title).toContain(topic);
      expect(caption.body).toContain(topic);
      const english = ip === "thirdstreet" && ["Instagram", "YouTube"].includes(platform);
      expect(caption.title).toContain(english ? `EP${String(episode).padStart(2, "0")}` : `第${episode}期`);
      expect(textOf(caption)).not.toMatch(placeholder);
    }
  });

  it.each(cases)("omits absent or invalid episodes for $ip / $platform", ({ ip, platform }) => {
    const expected = basicCaption(work(ip, platform));
    for (const episode of [null, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      const input = { ...work(ip, platform), episode } as Parameters<typeof basicCaption>[0];
      const caption = basicCaption(input);
      expect(caption).toEqual(expected);
      expect(caption.title).not.toMatch(/第.*期|\bEP\d|EPxx/);
    }
  });

  it.each(cases)("does not use scene, file names, or extra evidence fields for $ip / $platform", ({ ip, platform }) => {
    const input = work(ip, platform);
    const base = basicCaption(input);
    const untrusted = {
      ...input,
      scene: "car SU7 Pip whisk 渔夫捉走了鹬蚌",
      filename: "EP08_亡羊补牢_SU7.mp4",
      transcript: "On it. My bad. This is a whisk.",
      notes: "南郭先生偷偷溜走了。",
    };
    expect(basicCaption(untrusted)).toEqual(base);
    expect(textOf(base)).not.toMatch(/SU7|小米|美女说车|Pip|Dot|Nib|Ollie|On it|My bad|whisk|渔夫|南郭|河滩|羊圈/);
  });

  it("defensively omits runtime null/undefined topic rather than serializing them", () => {
    for (const topic of [null, undefined]) {
      const input = { ...work("panda", "抖音"), topic } as unknown as Parameters<typeof basicCaption>[0];
      expect(basicCaption(input)).toEqual(basicCaption(work("panda", "抖音")));
    }
  });

  it("does not share editable arrays between calls", () => {
    const first = basicCaption(work("panda", "抖音"));
    first.tags.push("自定义");
    first.warnings.length = 0;
    const next = basicCaption(work("panda", "抖音"));
    expect(next.tags).toHaveLength(5);
    expect(next.warnings).toEqual(warnings);
  });

  it("rejects unsupported IP instead of silently choosing a different brand", () => {
    expect(() => basicCaption(work("not-an-ip", "抖音"))).toThrow("不支持的IP");
  });
});

describe("panda basic caption format", () => {
  it.each(PLATFORMS)("passes normalizeCaption and keeps three paragraphs / five tags on %s", platform => {
    // These are the placeholder forms supported by the existing shared captionTopic helper.
    for (const topic of ["亡羊补牢", "《亡羊补牢》", "", "待识别作品", "待识别", "未知", "null", "undefined", "成语", "本期成语"]) {
      for (const episode of [null, 8]) {
        const input = work("panda", platform, topic, episode);
        const caption = basicCaption(input);
        expect(normalizeCaption(input, caption)).toEqual({
          title: caption.title, body: caption.body, tags: caption.tags,
        });
        const paragraphs = caption.body.split("\n\n");
        expect(paragraphs).toHaveLength(3);
        expect(paragraphs[1]).toContain(topic.includes("亡羊补牢")
          ? "熊猫夫子带你看《亡羊补牢》："
          : "熊猫夫子带你看这个故事：");
        expect(paragraphs[2]).toMatch(/^问问孩子：.*为什么？$/);
        expect(caption.tags).toEqual([
          "熊猫夫子课堂", topic.includes("亡羊补牢") ? "亡羊补牢" : "亲子故事",
          "成语故事", "儿童动画", "亲子共学",
        ]);
      }
    }
  });

  it("uses a confirmed idiom only as a reading topic, not its original story or moral", () => {
    const caption = basicCaption(work("panda", "抖音", "亡羊补牢", 8));
    expect(caption.title).toContain("第8期《亡羊补牢》");
    expect(caption.body).toContain("一起读一读、想一想");
    expect(caption.body.replace("《亡羊补牢》", "")).not.toMatch(/羊|丢|补牢|修|损失|及时|来得及|还不晚/);
  });
});

describe("brand and platform fallback styles", () => {
  it.each(PLATFORMS)("jinguo uses invitations without inventing teaching words on %s", platform => {
    const unknown = basicCaption(work("jinguo", platform));
    const known = basicCaption(work("jinguo", platform, "厨房用品"));
    expect(unknown.title).toContain("金果大外语");
    expect(known.title).toContain("厨房用品英语");
    expect(known.body).toContain("从「厨房用品」这个主题聊起");
    for (const caption of [unknown, known]) {
      expect(caption.body).toContain("评论区");
      expect(textOf(caption)).not.toMatch(/美女说车|SU7|小米|whisk|cutting board|headlight|get in|片中|视频里|跟着念/i);
    }
    expect(basicCaption(work("jinguo", platform, "厨房英语")).title).not.toContain("英语英语");
  });

  it.each(["Instagram", "YouTube"])("thirdstreet uses natural English invitations on %s", platform => {
    const caption = basicCaption(work("thirdstreet", platform));
    expect(caption.body).toContain("Join Third Street Tails");
    expect(caption.body).toContain("Tell us in the comments.");
    expect(caption.title + caption.body).not.toMatch(/[\u4e00-\u9fff]/);
    expect(caption.title).not.toMatch(/EPxx|EP00|EPnull/);
    expect(textOf(caption)).not.toMatch(/Pip|Dot|Nib|Ollie|Don't push your luck|On it|My bad|runs|jumps|toilet roll/i);
  });

  it.each(["抖音", "小红书", "视频号"])("thirdstreet uses Chinese brand invitations on %s", platform => {
    const caption = basicCaption(work("thirdstreet", platform));
    expect(caption.title).toContain("三街萌宠社");
    expect(caption.body).toContain("共学日常英语");
    expect(caption.body).toContain("评论区");
  });
});
