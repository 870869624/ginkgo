import { captionTopic } from "./ipRules";

const SUMMARY = "基础文案（仅按IP/已确认主题生成，未描述视频专属情节）";
const WARNING = "已生成可直接使用的基础文案；可自行编辑。";

/** Only confirmed metadata is used; scene and uploaded assets are not evidence. */
export function basicCaption(work: {
  ip: string;
  topic: string;
  episode: number | null;
  platform: string;
  scene: string;
}): {
  title: string;
  body: string;
  tags: string[];
  summary: string;
  needsInfo: false;
  warnings: string[];
} {
  const normalizedTopic = captionTopic(typeof work.topic === "string" ? work.topic : "");
  const topic = /^(?:unknown|未知主题|主题待识别)$/i.test(normalizedTopic)
    ? ""
    : normalizedTopic;
  const episode = Number.isInteger(work.episode) && Number(work.episode) > 0
    ? work.episode
    : null;
  const chineseEpisode = episode === null ? "" : `·第${episode}期`;
  const englishEpisode = episode === null ? "" : ` · EP${String(episode).padStart(2, "0")}`;
  let title: string;
  let body: string;
  let tags: string[];

  if (work.ip === "panda") {
    title = `和孩子一起读懂一个成语，好吗？｜熊猫夫子课堂${chineseEpisode}${topic ? `《${topic}》` : ""}`;
    const anchor = topic ? `熊猫夫子带你看《${topic}》：` : "熊猫夫子带你看这个故事：";
    body = [
      "和孩子留一点共读时间，一起聊聊故事，也听听彼此的想法。",
      `${anchor}一起读一读、想一想，分享你们各自的理解。`,
      "问问孩子：你想和家人分享生活中的哪件小事，为什么？",
    ].join("\n\n");
    tags = ["熊猫夫子课堂", topic || "亲子故事", "成语故事", "儿童动画", "亲子共学"];
  } else if (work.ip === "jinguo") {
    const heading = topic ? (/英语|english/i.test(topic) ? topic : `${topic}英语`) : "生活里的英语";
    title = `${heading}，想从哪儿学起？｜金果大外语${chineseEpisode}`;
    body = [
      topic
        ? `从「${topic}」这个主题聊起，和金果大外语一起练习生活英语。`
        : "和金果大外语一起学点生活英语，从你感兴趣的话题开始。",
      "你最想学习哪种生活场景的英语？欢迎在评论区聊聊。",
    ].join("\n\n");
    tags = ["金果大外语", "生活英语", "英语口语", "一起学英语", "英语学习"];
  } else if (work.ip === "thirdstreet") {
    const platform = work.platform.trim().toLowerCase();
    if (platform === "instagram" || platform === "youtube") {
      const hook = topic ? `Explore “${topic}” together` : "Learn English together";
      title = platform === "instagram"
        ? `AI Pet Mini-Series${englishEpisode} | ${hook}`
        : `${hook} | Third Street Tails${englishEpisode}`;
      body = [
        topic
          ? `Join Third Street Tails for a little English learning around “${topic}”.`
          : "Join Third Street Tails for a little everyday English learning.",
        "What everyday topic would you like to explore together? Tell us in the comments.",
      ].join("\n\n");
    } else {
      title = `${topic ? `${topic}，一起聊聊？` : "日常英语，一起轻松学？"}｜三街萌宠社${chineseEpisode}`;
      body = [
        topic
          ? `和三街萌宠社一起，从「${topic}」聊起，轻松共学日常英语。`
          : "和三街萌宠社一起，留一点时间轻松共学日常英语。",
        "你最想聊哪个生活话题？欢迎在评论区分享，一起交流。",
      ].join("\n\n");
    }
    tags = ["ThirdStreetTails", "AIPetMiniSeries", "LearnEnglish", "EverydayEnglish"];
  } else {
    throw new Error("不支持的IP");
  }

  return { title, body, tags, summary: SUMMARY, needsInfo: false, warnings: [WARNING] };
}
