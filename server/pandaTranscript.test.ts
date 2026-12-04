import { describe, expect, it } from "vitest";
import { normalizePandaTranscript } from "../shared/pandaTranscript";
import { identifyPrompt, mergeIdentification, normalizeCaption } from "./captionHelpers";

const transcript = "音乐队里有个人,一个音也不会吹。他能混多久呢? 我不会吹鱼,混在里面,谁也听不出来。南郭先生,你的鱼怎么没声音呀? 大王说了,从今天起,一个一个吹。南郭先生,你先来。要是早点好好学,就不用偷偷溜走了。小朋友们,烂鱼充数,是说,没有真本领的人,混在有本领的人里面凑数。";
const normalizedTranscript = transcript.replace("烂鱼充数", "滥竽充数");
const storyOnly = "南郭先生不会吹鱼，混在音乐队里。大王让三百人一个一个吹，他偷偷溜走了。";
const work = {
  ip: "panda", topic: "待识别作品", episode: null, scene: "life", notes: "", transcript,
};
const identification = { topic: "滥竽充数", episode: null, scene: null } as const;

describe("normalizePandaTranscript: evidence-limited homophone correction", () => {
  it("corrects only the explicitly named idiom in the real transcript sample", () => {
    expect(normalizePandaTranscript(transcript)).toBe(normalizedTranscript);
    expect(normalizePandaTranscript(transcript)).toContain("我不会吹鱼");
    expect(normalizePandaTranscript(transcript)).toContain("你的鱼怎么没声音呀");
  });

  it.each(["烂鱼充数", "滥鱼充数", "滥于充数"])("corrects the whitelisted name %s with all context markers", name => {
    const text = `南郭先生不会吹，混在乐队里。小朋友们，《${name}》是今天的成语。`;
    expect(normalizePandaTranscript(text)).toBe(text.replace(name, "滥竽充数"));
  });

  it("accepts 凑数 context without requiring the additional 混 marker", () => {
    expect(normalizePandaTranscript("南郭先生不会吹，在乐队里凑数。成语叫滥鱼充数。"))
      .toBe("南郭先生不会吹，在乐队里凑数。成语叫滥竽充数。");
  });

  it.each([
    ["no 南郭", "一个人不会吹鱼，混在音乐队里。小朋友们，烂鱼充数。"],
    ["no 吹", "南郭先生混在音乐队里。小朋友们，烂鱼充数。"],
    ["no 混 or 凑数", "南郭先生不会吹鱼。小朋友们，烂鱼充数。"],
    ["name alone", "烂鱼充数"],
    ["isolated fish mention", "鱼"],
    ["story without an explicit name", storyOnly],
    ["unsupported similar spelling", "南郭先生不会吹，混在乐队里。这叫烂于充数。"],
    ["filename alone", "熊猫第30期_烂鱼充数.mp4"],
    ["filename with story context", `${storyOnly}\n文件名：烂鱼充数.mp4`],
    ["path with story context", `${storyOnly}\n/home/videos/烂鱼充数.mp4`],
    ["already correct", normalizedTranscript],
    ["empty text", ""],
  ])("leaves %s unchanged", (_label, text) => {
    expect(normalizePandaTranscript(text)).toBe(text);
  });

  it("is idempotent and leaves the source string unchanged", () => {
    const source = transcript;
    const corrected = normalizePandaTranscript(source);
    expect(normalizePandaTranscript(corrected)).toBe(corrected);
    expect(source).toBe(transcript);
    expect(source).toContain("烂鱼充数");
  });
});

describe("mergeIdentification: panda normalized text grounding", () => {
  it.each(["滥竽充数", "烂鱼充数", "滥鱼充数", "滥于充数", "《烂鱼充数》"])(
    "grounds candidate %s using the normalized explicit source name", topic => {
      const source = Object.freeze({ ...work });
      expect(mergeIdentification(source, { ...identification, topic })).toEqual({
        topic: "滥竽充数", episode: null, scene: "life",
      });
      expect(source.transcript).toBe(transcript);
      expect(source.topic).toBe("待识别作品");
    },
  );

  it("grounds a homophone candidate against an already correct source name", () => {
    expect(mergeIdentification({ ...work, transcript: normalizedTranscript }, { ...identification, topic: "烂鱼充数" }).topic)
      .toBe("滥竽充数");
  });

  it.each([
    "一个人不会吹，混在里面。成语叫烂鱼充数。",
    "南郭先生混在里面。成语叫烂鱼充数。",
    "南郭先生不会吹。成语叫烂鱼充数。",
  ])("does not ground a corrected candidate with incomplete context: %s", text => {
    expect(mergeIdentification({ ...work, transcript: text }, identification).topic).toBe("待识别作品");
  });

  it.each(["滥竽充数", "烂鱼充数"])("does not infer candidate %s from 南郭 story without a spoken name", topic => {
    expect(mergeIdentification({ ...work, transcript: storyOnly }, { ...identification, topic }).topic)
      .toBe("待识别作品");
  });

  it("does not use a homophone filename as spoken-name evidence", () => {
    expect(mergeIdentification({ ...work, notes: "文件名：烂鱼充数.mp4", transcript: storyOnly }, identification).topic)
      .toBe("待识别作品");
  });

  it.each(["守株待兔", "烂鱼充数"])("does not overwrite already filled topic %s", topic => {
    expect(mergeIdentification({ ...work, topic }, identification).topic).toBe(topic);
  });

  it.each(["jinguo", "thirdstreet"])("does not normalize or change existing grounding behavior for %s", ip => {
    expect(mergeIdentification({ ...work, ip }, { ...identification, topic: "烂鱼充数" }).topic)
      .toBe("烂鱼充数");
    expect(mergeIdentification({ ...work, ip, transcript: "真实教学内容" }, { ...identification, topic: "真实教学主题" }).topic)
      .toBe("真实教学主题");
  });

  it("retains null episode and rejects unmarked story numbers or a suggested episode", () => {
    const result = mergeIdentification({ ...work, transcript: `${transcript} 乐队有三百人。` }, { ...identification, episode: 300 });
    expect(result.topic).toBe("滥竽充数");
    expect(result.episode).toBeNull();
    const caption = normalizeCaption({ ...work, ...result }, {
      title: "他能在乐队里混多久？",
      body: "南郭先生不会吹，混在乐队里。\n\n大王要求一个一个吹，他偷偷溜走。熊猫夫子带你看《滥竽充数》：要认真学本领。\n\n问问孩子：你想认真学好什么本领？",
      tags: [],
    });
    expect(caption.title).toBe("他能在乐队里混多久？｜熊猫夫子课堂《滥竽充数》");
    expect(caption.title).not.toMatch(/第.*期/);
  });

  it("still accepts only an explicitly grounded episode and preserves a filled episode", () => {
    expect(mergeIdentification({ ...work, notes: "第12期" }, { ...identification, episode: 12 }).episode).toBe(12);
    expect(mergeIdentification({ ...work, episode: 8 }, { ...identification, episode: 12 }).episode).toBe(8);
  });

  it("keeps the prompt's no-story-guessing rule alongside the evidence-limited correction", () => {
    expect(identifyPrompt).toContain("只有资料明确说出成语名称时才提取为topic");
    expect(identifyPrompt).toContain("不能根据剧情或文件名猜名称");
    expect(identifyPrompt).toContain("滥于充数");
    expect(identifyPrompt).toContain("未明确就null");
  });
});
