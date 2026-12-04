import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import {canAccess} from './hubAuth';
import {validateUpload,matchesSignature,MAX_VIDEO} from './assetRouter';
import {hasCaptionSource} from './aiRouter';
import {buildPrompt,normalizeTags,captionTopic,IPS,IP_IDS} from '../shared/ipRules';
import {hashInvite} from './teamRouter';
import {appRouter} from './routers';
import type {TrpcContext} from './_core/context';
import {partSize,UPLOAD_CHUNK_BYTES} from './uploadTransport';
import {hasAudibleSignal} from './media';
import {getDb} from './db';
import {invokeLLM} from './_core/llm';
import {transcribeVideo} from './media';
import {works,assets,members,versions} from '../drizzle/schema';
import {getTableName,type SQL} from 'drizzle-orm';
import {MySqlDialect} from 'drizzle-orm/mysql-core';
import {captionResultSchema,identifyResultSchema,explicitEpisodes,mergeIdentification,normalizeCaption} from './captionHelpers';
import {assertWorkIdle,nextWorkTime,PROCESSING_LEASE_MS} from './workState';
import {parseStrictJsonResponse} from './strictJson';

vi.mock('./db',()=>({getDb:vi.fn()}));
vi.mock('./_core/llm',()=>({invokeLLM:vi.fn()}));
vi.mock('./media',async(importOriginal)=>({...await importOriginal<typeof import('./media')>(),transcribeVideo:vi.fn()}));

describe('Team privacy boundaries',()=>{
 it('creators can only access their own work',()=>{expect(canAccess(1,1,false)).toBe(true);expect(canAccess(2,1,false)).toBe(false);});
 it('administrator can access team work',()=>expect(canAccess(2,1,true)).toBe(true));
 const caller=appRouter.createCaller({user:null,req:{headers:{}},res:{}} as TrpcContext);
 it('blocks anonymous work listing',async()=>{await expect(caller.works.list()).rejects.toMatchObject({code:'UNAUTHORIZED'});});
 it('blocks anonymous upload authorization',async()=>{await expect(caller.assets.begin({name:'test.mp4',mime:'video/mp4',size:30,kind:'video'})).rejects.toMatchObject({code:'UNAUTHORIZED'});});
 it('blocks anonymous invitations',async()=>{await expect(caller.team.invite()).rejects.toMatchObject({code:'UNAUTHORIZED'});});
 it('stores invitation digests rather than raw tokens',()=>{expect(hashInvite('private-token')).not.toContain('private-token');expect(hashInvite('private-token')).toHaveLength(64);expect(hashInvite('a')).not.toBe(hashInvite('b'));});
});
describe('Safe media uploads',()=>{
 it('blocks silence before requesting a speech transcript',()=>{expect(hasAudibleSignal('max_volume: -91.0 dB')).toBe(false);expect(hasAudibleSignal('max_volume: -inf dB')).toBe(false);expect(hasAudibleSignal('max_volume: -8.3 dB')).toBe(true);expect(hasAudibleSignal('')).toBe(false);});
 it('uses bounded upload chunks and preserves the last remainder',()=>{expect(partSize(UPLOAD_CHUNK_BYTES+17,0)).toBe(UPLOAD_CHUNK_BYTES);expect(partSize(UPLOAD_CHUNK_BYTES+17,1)).toBe(17);expect(partSize(1024,0)).toBe(1024);});
 it('rejects nonexistent and invalid chunk indices',()=>{expect(()=>partSize(1024,1)).toThrow();expect(()=>partSize(1024,-1)).toThrow();expect(()=>partSize(1024,0.5)).toThrow();});
 it('accepts supported video and cover types',()=>{expect(()=>validateUpload('video','video/mp4',1000)).not.toThrow();expect(()=>validateUpload('cover','image/png',1000)).not.toThrow();});
 it('rejects executable and HTML files',()=>{expect(()=>validateUpload('cover','text/html',100)).toThrow();expect(()=>validateUpload('video','application/x-msdownload',100)).toThrow();});
 it('enforces size limits and nonempty files',()=>{expect(()=>validateUpload('video','video/mp4',MAX_VIDEO+1)).toThrow();expect(()=>validateUpload('cover','image/png',0)).toThrow();expect(()=>validateUpload('cover','image/png',16*1024*1024)).toThrow();});
 it('verifies actual file signatures, not only extensions',()=>{expect(matchesSignature(Buffer.from([255,216,255,200]),'image/jpeg')).toBe(true);expect(matchesSignature(Buffer.from('<script>alert(1)</script>'),'image/jpeg')).toBe(false);expect(matchesSignature(Buffer.from([137,80,78,71,13,10,26,10]),'image/png')).toBe(true);expect(matchesSignature(Buffer.from('0000ftypisom0000'),'video/mp4')).toBe(true);});
});
describe('IP-matched captions',()=>{
 it('only enables the three approved IPs, not MeMe',()=>{expect(IP_IDS).toEqual(['thirdstreet','jinguo','panda']);expect(Object.values(IPS).map(i=>i.name)).not.toContain('MeMe咪');});
 it('uses recognizable Chinese dialogue to refine the caption',()=>expect(hasCaptionSource({notes:'',transcript:'小羊从破洞跑了，养羊人听劝修好羊圈，后来没有再丢羊。'})).toBe(true));
 it('selects basic copy instead of blocking when there is no transcript',()=>expect(hasCaptionSource({notes:'',transcript:null})).toBe(false));
 it('uses optional creator notes to refine the caption',()=>expect(hasCaptionSource({notes:'小朋友看到养羊人修好羊圈之后，明白及时补救的意义。',transcript:null})).toBe(true));
 it('matches a specific skill and explicitly prohibits invented scenes',()=>{const p=buildPrompt({ip:'panda',episode:8,topic:'鹬蚌相争',scene:'life',platform:'抖音',notes:'',transcript:null});expect(p).toContain('熊猫夫子带你看');expect(p).toContain('不要假称看过视频画面');expect(p).not.toContain('AI Pet Mini-Series');});
 it('keeps car content separate from kitchen lessons',()=>{expect(IPS.jinguo.rules).toContain('厨房');expect(IPS.jinguo.rules).toContain('不写美女说车');});
 it('normalizes and deduplicates tags',()=>expect(normalizeTags(['#成语故事','成语故事',' #亲子共学 ',''])).toEqual(['成语故事','亲子共学']));
});

const WORK_ID='10000000-0000-4000-8000-000000000001';
const VIDEO_ID='20000000-0000-4000-8000-000000000001';
const pandaBody='羊圈破了一个洞，养羊人起初没有在意，小羊被狼叼走了。\n\n他听劝修好羊圈，再没有丢羊。熊猫夫子带你看《亡羊补牢》：发现问题就及时补救。\n\n问问孩子：当你发现自己犯了错，可以怎样补救？';
const storyBody=pandaBody.replace('《亡羊补牢》','这个故事');
const completeNotes='小羊从破洞跑了，养羊人起初不听劝，后来及时修好羊圈，再没有丢羊。';
const dialect=new MySqlDialect();
type Work=typeof works.$inferSelect;
type AnyRow=Record<string,unknown>;

// Small in-memory DB double: evaluate the actual Drizzle equality predicates so
// tests catch missing revision/timestamp/status guards, rather than blindly
// returning affectedRows=1 for every update. No real user DB or LLM is accessed.
function memoryDatabase(initial:Partial<Work>={}) {
 const work:Work={id:WORK_ID,creatorId:1,ip:'panda',episode:null,topic:'待识别作品',scene:'life',platform:'抖音',notes:completeNotes,transcript:null,status:'draft',videoId:VIDEO_ID,coverId:null,duration:12,title:'',body:'',tags:[],summary:null,warnings:[],revision:0,skillVersion:'1.0',createdAt:100,updatedAt:100,...initial};
 const tables:Record<string,AnyRow[]>={
  [getTableName(works)]:[work as unknown as AnyRow],
  [getTableName(members)]:[{userId:1,role:'creator',joinedAt:100}],
  [getTableName(assets)]:[{id:VIDEO_ID,ownerId:1,workId:WORK_ID,storageKey:'never-accessed.mp4',name:'第99期-其他故事.mp4',status:'ready',kind:'video'}],
  [getTableName(versions)]:[],
 };
 let failNextWorkUpdate=false;
 const updates:{table:string;patch:AnyRow;sql:string}[]=[];
 function matches(row:AnyRow,filter?:SQL) {
  if(!filter)return true;
  const {sql,params}=dialect.sqlToQuery(filter);
  let parameter=0;
  const comparisons=Array.from(sql.matchAll(/`[^`]+`\.`([^`]+)` (= \?|is null)/g));
  if(!comparisons.length)throw new Error(`Unsupported test query: ${sql}`);
  return comparisons.every(match=>match[2]==='is null'?row[match[1]]==null:row[match[1]]===params[parameter++]);
 }
 const db={
  select:vi.fn(()=>{
   let tableName='',filter:SQL|undefined;
   const rows=()=>tables[tableName].filter(row=>matches(row,filter)).map(row=>({...row}));
   const query={from(table:Parameters<typeof getTableName>[0]){tableName=getTableName(table);return query;},where(value:SQL){filter=value;return query;},orderBy(){return query;},limit(n:number){return Promise.resolve(rows().slice(0,n));},then(resolve:(value:AnyRow[])=>unknown,reject:(error:unknown)=>unknown){return Promise.resolve(rows()).then(resolve,reject);}};
   return query;
  }),
  update:vi.fn((table:Parameters<typeof getTableName>[0])=>({set(patch:AnyRow){return {async where(filter:SQL){
   const tableName=getTableName(table);updates.push({table:tableName,patch,sql:dialect.sqlToQuery(filter).sql});
   if(table===works&&failNextWorkUpdate){failNextWorkUpdate=false;return [{affectedRows:0}];}
   let affectedRows=0;for(const row of tables[tableName])if(matches(row,filter)){Object.assign(row,patch);affectedRows++;}
   return [{affectedRows}];
  }};}})),
  insert:vi.fn((table:Parameters<typeof getTableName>[0])=>({async values(value:AnyRow){tables[getTableName(table)].push({...value});return [{affectedRows:1}];}})),
  transaction:vi.fn(async(fn:(tx:unknown)=>Promise<unknown>)=>{
   const snapshots=Object.fromEntries(Object.entries(tables).map(([key,rows])=>[key,rows.map(row=>({...row}))]));
   try{return await fn(db);}catch(error){for(const [key,rows] of Object.entries(snapshots))tables[key]=rows;throw error;}
  }),
 };
 return {db,work,tables,updates,failNextUpdate(){failNextWorkUpdate=true;},setRole(role:'creator'|'admin'){tables[getTableName(members)][0].role=role;}};
}
function authenticatedCaller() {
 return appRouter.createCaller({user:{id:1,openId:'unit-test-creator',role:'user',name:'Creator',email:null,loginMethod:null,createdAt:new Date(),updatedAt:new Date(),lastSignedIn:new Date()},req:{headers:{}},res:{}} as TrpcContext);
}
function modelResult(result:unknown) {
 const payload=result&&typeof result==='object'&&'topic' in result?{hasEvidence:true,...result}:result;
 return {id:'mock',created:0,model:'gpt-6-luna',choices:[{index:0,message:{role:'assistant' as const,content:JSON.stringify(payload)},finish_reason:'stop'}]};
}
function captionResult(body=pandaBody) {
 return {title:'发现羊丢了，现在修羊圈还晚吗？',body,tags:['错误标签'],summary:'养羊人听劝补好羊圈。',needsInfo:false,warnings:[]};
}

function modelText(content:string,finish_reason:string|null='stop') {
 return {...modelResult(null),choices:[{index:0,message:{role:'assistant' as const,content},finish_reason}]};
}

describe('Strict complete model JSON responses',()=>{
 const metadata={topic:'亡羊补牢',episode:null,scene:'life',hasEvidence:true};
 const json=JSON.stringify(metadata);
 it.each([
  ['plain JSON',json],
  ['whitespace-padded JSON',` \n${json}\n `],
  ['JSON fence',`\uFEFF \n\x60\x60\x60json\n${json}\n\x60\x60\x60\n`],
  ['unlabelled fence',`\x60\x60\x60\n${json}\n\x60\x60\x60`],
  ['case-insensitive JSON fence with CRLF',`\x60\x60\x60JSON\r\n${json}\r\n\x60\x60\x60`],
 ])('accepts only a whole %s',(_name,content)=>{
  expect(parseStrictJsonResponse(modelText(content),identifyResultSchema)).toEqual(metadata);
 });
 it('accepts exactly two semantically identical complete provider objects, regardless of key order',()=>{
  const reordered=JSON.stringify({hasEvidence:true,scene:'life',episode:null,topic:'亡羊补牢'});
  expect(parseStrictJsonResponse(modelText(`${json}\n${reordered}`),identifyResultSchema)).toEqual(metadata);
  const caption=captionResult();
  const reorderedCaption=Object.fromEntries(Object.entries(caption).reverse());
  expect(parseStrictJsonResponse(modelText(JSON.stringify(caption)+'\n'+JSON.stringify(reorderedCaption)),captionResultSchema)).toEqual(caption);
 });
 it.each([
  ['incomplete JSON',json.slice(0,-1)],
  ['missing closing fence',`\x60\x60\x60json\n${json}`],
  ['leading prose',`Here is JSON: ${json}`],
  ['trailing prose',`${json}\nDone.`],
  ['conflicting objects',`${json}\n${JSON.stringify({...metadata,topic:'守株待兔'})}`],
  ['three repeated objects',`${json}\n${json}\n${json}`],
  ['incomplete duplicate object',`${json}\n${json.slice(0,-1)}`],
  ['duplicate plus prose',`${json}\n${json}\nDone.`],
  ['multiple fences',`\x60\x60\x60json\n${json}\n\x60\x60\x60\n\x60\x60\x60json\n${json}\n\x60\x60\x60`],
  ['wrong language fence',`\x60\x60\x60javascript\n${json}\n\x60\x60\x60`],
 ])('rejects %s rather than extracting or repairing JSON',(_name,content)=>{
  expect(()=>parseStrictJsonResponse(modelText(content),identifyResultSchema)).toThrow('response rejected: syntax');
 });
 it.each(['length','content_filter','tool_calls',null])('rejects finish_reason=%s even with valid JSON',reason=>{
  expect(()=>parseStrictJsonResponse(modelText(json,reason),identifyResultSchema)).toThrow('response rejected: incomplete');
 });
 it('rejects empty/non-text/missing responses without supplying default metadata',()=>{
  for(const content of ['', '   ', null, []]) expect(()=>parseStrictJsonResponse(modelText(content as never),identifyResultSchema)).toThrow('response rejected: empty');
  expect(()=>parseStrictJsonResponse({choices:[]},identifyResultSchema)).toThrow('response rejected: incomplete');
 });
 it('strictly rejects extra fields, missing keys, coerced types and invalid caption fields',()=>{
  for(const data of [{...metadata,extra:true},{topic:null},{...metadata,episode:'8'},{...metadata,hasEvidence:'true'}]) {
   expect(()=>parseStrictJsonResponse(modelResult(data),identifyResultSchema)).toThrow('response rejected: schema');
  }
  expect(()=>parseStrictJsonResponse(modelResult({...captionResult(),extra:true}),captionResultSchema)).toThrow('response rejected: schema');
  expect(()=>parseStrictJsonResponse(modelResult({...captionResult(),tags:[1]}),captionResultSchema)).toThrow('response rejected: schema');
 });
});

describe('Pure text metadata extraction and caption guardrails',()=>{
 it('recognizes only explicitly labelled episode numbers, including Chinese',()=>{
  expect(explicitEpisodes('3只小羊，12月1日，经历2次失败')).toEqual([]);
  expect(explicitEpisodes('第十二期，第12集，EP12，Episode 12')).toEqual([12]);
  expect(explicitEpisodes('第九十九期，第二百零三集，EP 0008')).toEqual([99,203,8]);
  expect(explicitEpisodes('第0期 EP10000')).toEqual([]);
 });
 it('will not turn a story quantity into an episode, even if the model tries',()=>{
  expect(mergeIdentification({topic:'待识别作品',episode:null,scene:'life',notes:'3只小羊去河边，养羊人发现羊圈破了。',transcript:null},{topic:null,episode:3,scene:null})).toEqual({topic:'待识别作品',episode:null,scene:'life'});
 });
 it('does not fill ambiguous episode numbers or overwrite supplied topic/episode',()=>{
  expect(mergeIdentification({topic:'亡羊补牢',episode:7,scene:'life',notes:'第8期',transcript:null},{topic:'守株待兔',episode:8,scene:null})).toMatchObject({topic:'亡羊补牢',episode:7});
  expect(mergeIdentification({topic:'待识别作品',episode:null,scene:'life',notes:'第8期，也有人说第9期',transcript:null},{topic:null,episode:8,scene:null}).episode).toBeNull();
 });
 it('does not overwrite any already-filled topic or invent a panda idiom from a similar plot',()=>{
  expect(mergeIdentification({ip:'panda',topic:'未知',episode:null,scene:'life',notes:completeNotes,transcript:null},{topic:'亡羊补牢',episode:null,scene:null}).topic).toBe('未知');
  expect(mergeIdentification({ip:'panda',topic:'待识别作品',episode:7,scene:'life',notes:completeNotes,transcript:null},{topic:'亡羊补牢',episode:8,scene:null})).toMatchObject({topic:'待识别作品',episode:7});
 });
 it('omits missing episode from the panda title while preserving all five fixed tags',()=>{
  const result=normalizeCaption({ip:'panda',episode:null,topic:'亡羊补牢'},captionResult());
  expect(result.title).toBe('发现羊丢了，现在修羊圈还晚吗？｜熊猫夫子课堂《亡羊补牢》');
  expect(result.tags).toEqual(['熊猫夫子课堂','亡羊补牢','成语故事','儿童动画','亲子共学']);
  expect(result.body.split('\n\n')).toHaveLength(3);
 });
 it('supports story-only panda copy and never inserts placeholder idioms',()=>{
  const result=normalizeCaption({ip:'panda',episode:null,topic:'待识别作品'},captionResult(storyBody));
  expect(result.title).not.toMatch(/《|null|第0期|待识别作品/);
  expect(result.body).toContain('熊猫夫子带你看这个故事：');
  expect(result.tags).toHaveLength(5);
  expect(()=>normalizeCaption({ip:'panda',episode:null,topic:'待识别作品'},captionResult())).toThrow('unconfirmed panda topic');
 });
 it('retains known panda episode format and rejects malformed paragraphs/placeholders',()=>{
  expect(normalizeCaption({ip:'panda',episode:8,topic:'亡羊补牢'},captionResult()).title).toContain('·第8期《亡羊补牢》');
  expect(()=>normalizeCaption({ip:'panda',episode:null,topic:'亡羊补牢'},captionResult('没有三段'))).toThrow();
  expect(()=>normalizeCaption({ip:'jinguo',episode:null,topic:'生活英语'},{title:'第0期',body:'厨房教学',tags:[]})).toThrow('placeholder');
 });
 it('builds story prompts with no required episode or English point, and no guessed idiom',()=>{
  const prompt=buildPrompt({ip:'panda',episode:null,topic:'待识别作品',scene:'life',platform:'抖音',notes:completeNotes,transcript:null});
  expect(prompt).toContain('期数、成语名或英文教学点缺失都不阻挡');
  expect(prompt).toContain('不得根据相似剧情捏造成语');
  expect(prompt).toContain('熊猫夫子带你看这个故事：');
  expect(prompt).not.toContain('第null期');expect(prompt).not.toContain('《待识别作品》');
  expect(captionTopic('《亡羊补牢》')).toBe('亡羊补牢');expect(captionTopic('待识别作品')).toBe('');
 });
 it('uses monotonic timestamps and blocks only live processing leases',()=>{
  const snapshot={id:WORK_ID,revision:0,status:'processing' as const,updatedAt:Date.now()};
  expect(()=>assertWorkIdle(snapshot)).toThrow('正在识别');
  expect(()=>assertWorkIdle({...snapshot,updatedAt:Date.now()-PROCESSING_LEASE_MS-1})).not.toThrow();
  const future=snapshot.updatedAt+10_000;
  expect(nextWorkTime({...snapshot,updatedAt:future})).toBe(future+1);
 });
});

describe('Upload-first backend API (mocked DB/media/LLM only)',()=>{
 let memory:ReturnType<typeof memoryDatabase>;
 beforeEach(()=>{
  vi.clearAllMocks();
  memory=memoryDatabase();
  vi.mocked(getDb).mockResolvedValue(memory.db as never);
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({topic:'亡羊补牢',episode:null,scene:'life'}));
  vi.mocked(transcribeVideo).mockResolvedValue(completeNotes);
 });
 afterEach(()=>vi.restoreAllMocks());
 it('creates a video-only draft with placeholder topic, null episode, empty notes',async()=>{
  memory.tables[getTableName(works)]=[];memory.tables[getTableName(assets)][0].workId=null;
  expect(await authenticatedCaller().works.create({id:WORK_ID,ip:'panda',episode:null,topic:'待识别作品',scene:'life',platform:'抖音',notes:'',videoId:VIDEO_ID,coverId:null,duration:null})).toEqual({id:WORK_ID});
  expect(memory.tables[getTableName(works)][0]).toMatchObject({topic:'待识别作品',episode:null,notes:'',coverId:null});
 });
 it('info normalizes an empty topic and resets state without changing caption revision',async()=>{
  memory.work.status='needs_info';memory.work.warnings=['旧警告'];
  expect(await authenticatedCaller().works.info({id:WORK_ID,topic:'   ',episode:null,platform:'抖音',notes:completeNotes})).toEqual({success:true});
  expect(memory.work).toMatchObject({topic:'待识别作品',episode:null,status:'draft',warnings:[],revision:0});
  expect(memory.updates[0].sql).toMatch(/`updatedAt`/);
 });
 it('info preserves existing saved caption but resets approved state to ready',async()=>{
  memory.work.body=pandaBody;memory.work.title='已有标题';memory.work.status='approved';
  await authenticatedCaller().works.info({id:WORK_ID,topic:'亡羊补牢',episode:9,platform:'视频号',notes:completeNotes});
  expect(memory.work).toMatchObject({topic:'亡羊补牢',episode:9,platform:'视频号',status:'ready',body:pandaBody});
 });
 it('info validates lengths, episode bounds, supported platform and ownership',async()=>{
  const info={id:WORK_ID,topic:'主题',episode:null,platform:'抖音' as const,notes:''};
  for(const bad of [{topic:'a'.repeat(241)},{notes:'a'.repeat(30001)},{episode:0},{episode:10000},{episode:1.5},{platform:'Instagram' as const}]) {
   await expect(authenticatedCaller().works.info({...info,...bad})).rejects.toMatchObject({code:'BAD_REQUEST'});
  }
  memory.work.creatorId=2;
  await expect(authenticatedCaller().works.info(info)).rejects.toMatchObject({code:'NOT_FOUND'});
  memory.setRole('admin');await expect(authenticatedCaller().works.info(info)).resolves.toEqual({success:true});
 });
 it('info rejects a processing work and a lost compare-and-swap update',async()=>{
  const info={id:WORK_ID,topic:'亡羊补牢',episode:null,platform:'抖音' as const,notes:completeNotes};
  memory.work.status='processing';memory.work.updatedAt=Date.now();
  await expect(authenticatedCaller().works.info(info)).rejects.toMatchObject({code:'CONFLICT'});
  expect(memory.updates).toHaveLength(0);
  memory.work.status='draft';memory.failNextUpdate();
  await expect(authenticatedCaller().works.info(info)).rejects.toMatchObject({code:'CONFLICT'});
  expect(memory.work.topic).toBe('待识别作品');
 });
 it('identifies missing metadata from text only with strict JSON and a 600-token cap',async()=>{
  memory.work.notes='熊猫夫子课堂第十二期《亡羊补牢》。'+completeNotes;
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({topic:'亡羊补牢',episode:12,scene:'life'}));
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'亡羊补牢',episode:12});
  expect(memory.work).toMatchObject({topic:'亡羊补牢',episode:12,status:'draft',revision:0});
  const call=vi.mocked(invokeLLM).mock.calls[0][0];
  expect(call).toMatchObject({model:'gpt-6-luna',max_tokens:600,response_format:{type:'json_schema',json_schema:{strict:true,schema:{additionalProperties:false}}}});
  expect(call.messages.every(message=>typeof message.content==='string')).toBe(true);
  expect(JSON.stringify(call.messages)).not.toContain('第99期-其他故事.mp4');
 });
 it('accepts a complete JSON fence for identify and generate without a paid retry',async()=>{
  memory.work.notes='《亡羊补牢》。'+completeNotes;
  vi.mocked(invokeLLM).mockResolvedValueOnce(modelText('```json\n'+JSON.stringify({topic:'亡羊补牢',episode:null,scene:'life',hasEvidence:true})+'\n```'));
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'亡羊补牢',episode:null});
  vi.mocked(invokeLLM).mockResolvedValueOnce(modelText('```json\n'+JSON.stringify(captionResult())+'\n```'));
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toEqual({needsInfo:false,warnings:[]});
  expect(invokeLLM).toHaveBeenCalledTimes(2);
  expect(memory.work).toMatchObject({status:'ready',revision:1,episode:null});
  expect(memory.tables[getTableName(versions)]).toHaveLength(1);
 });
 it.each(['identify','generate'] as const)('rejects truncated %s responses even if JSON is valid, preserving saved work',async operation=>{
  memory.work.topic='亡羊补牢';memory.work.body=pandaBody;memory.work.title='旧标题';memory.work.status='ready';memory.work.revision=2;
  const result=operation==='identify'?{topic:'不同主题',episode:null,scene:'life',hasEvidence:true}:captionResult();
  vi.mocked(invokeLLM).mockResolvedValue(modelText(JSON.stringify(result),'length'));
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  if(operation==='identify') await expect(authenticatedCaller().ai.identify({id:WORK_ID})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  else await expect(authenticatedCaller().ai.generate({id:WORK_ID,overwrite:true,revision:2})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  expect(invokeLLM).toHaveBeenCalledTimes(1);
  expect(memory.work).toMatchObject({topic:'亡羊补牢',episode:null,title:'旧标题',body:pandaBody,status:'ready',revision:2});
  expect(memory.tables[getTableName(versions)]).toHaveLength(0);
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[caption]'),...operation==='identify'?['ModelJsonResponseError: incomplete']:[WORK_ID,'ModelJsonResponseError: Model JSON response rejected: incomplete']);
 });
 it.each(['identify','generate'] as const)('rejects unknown %s fields rather than silently accepting them',async operation=>{
  memory.work.topic='亡羊补牢';
  const result=operation==='identify'?{topic:'不同主题',episode:null,scene:'life',hasEvidence:true}:captionResult();
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({...result,unapprovedField:true}));
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  if(operation==='identify') await expect(authenticatedCaller().ai.identify({id:WORK_ID})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  else await expect(authenticatedCaller().ai.generate({id:WORK_ID})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  expect(memory.work).toMatchObject({topic:'亡羊补牢',episode:null,body:'',status:'draft',revision:0});
  expect(memory.tables[getTableName(versions)]).toHaveLength(0);
 });
 it('keeps creator-provided topic and episode, filling only missing values',async()=>{
  memory.work.topic='养羊人的故事';memory.work.notes='本期为第8期。'+completeNotes;
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({topic:'不该覆盖',episode:8,scene:null}));
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'养羊人的故事',episode:8});
  vi.mocked(invokeLLM).mockClear();memory.work.notes='';
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'养羊人的故事',episode:8});
  expect(invokeLLM).not.toHaveBeenCalled();
 });
 it('keeps unknown episode null and unknown panda topic usable for story generation',async()=>{
  vi.mocked(invokeLLM).mockResolvedValueOnce(modelResult({topic:null,episode:3,scene:null}));
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'待识别作品',episode:null});
  vi.mocked(invokeLLM).mockResolvedValueOnce(modelResult(captionResult(storyBody)));
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toEqual({needsInfo:false,warnings:[]});
  expect(memory.work).toMatchObject({status:'ready',revision:1,episode:null,topic:'待识别作品'});
  expect(memory.work.title+memory.work.body+memory.work.tags.join(' ')).not.toMatch(/待识别作品|null|第0期|《/);
 });
 it.each(['panda','jinguo','thirdstreet'] as const)('directly generates usable %s basic copy without notes or audio, without a model call',async ip=>{
  memory.work.ip=ip;memory.work.platform=ip==='thirdstreet'?'Instagram':'抖音';
  memory.work.notes='';memory.work.transcript=null;
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'待识别作品',episode:null});
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toMatchObject({needsInfo:false});
  expect(memory.work).toMatchObject({status:'ready',revision:1,notes:'',transcript:null,episode:null,videoId:VIDEO_ID});
  expect(memory.work.body.length).toBeGreaterThan(10);expect(memory.work.title.length).toBeGreaterThan(3);
  expect(memory.work.summary).toContain('基础文案');
  expect(memory.work.title+memory.work.body+memory.work.tags.join(' ')).not.toMatch(/待识别作品|null|undefined|南郭|小羊|Ollie|Pip|小米|SU7/);
  expect(memory.tables[getTableName(versions)]).toHaveLength(1);expect(invokeLLM).not.toHaveBeenCalled();
 });
 it('leaves metadata unknown without a content-entry gate if the source is only music',async()=>{
  memory.work.notes='背景音乐，没有台词或字幕。';
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({topic:null,episode:null,scene:null,hasEvidence:false}));
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'待识别作品',episode:null});
  expect(memory.work).toMatchObject({status:'draft',topic:'待识别作品',episode:null,warnings:[]});
 });
 it('continues through silent transcription and directly generates basic copy',async()=>{
  memory.work.notes='';vi.mocked(transcribeVideo).mockRejectedValue(new Error('no speech'));
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  expect(await authenticatedCaller().ai.transcribe({id:WORK_ID})).toEqual({transcript:null});
  expect(memory.work.status).toBe('draft');
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toMatchObject({needsInfo:false});
  expect(memory.work.status).toBe('ready');expect(memory.work.body).not.toBe('');
  expect(invokeLLM).not.toHaveBeenCalled();
 });
 it('skips overlong speech extraction without blocking copy generation',async()=>{
  memory.work.notes='';memory.work.duration=601;
  expect(await authenticatedCaller().ai.transcribe({id:WORK_ID})).toEqual({transcript:null});
  expect(transcribeVideo).not.toHaveBeenCalled();
  await authenticatedCaller().ai.generate({id:WORK_ID});
  expect(memory.work.status).toBe('ready');expect(memory.work.body).not.toBe('');
 });
 it('refuses identify for other creators or active processing without invoking the model',async()=>{
  memory.work.creatorId=2;
  await expect(authenticatedCaller().ai.identify({id:WORK_ID})).rejects.toMatchObject({code:'NOT_FOUND'});
  memory.work.creatorId=1;memory.work.status='processing';memory.work.updatedAt=Date.now();
  await expect(authenticatedCaller().ai.identify({id:WORK_ID})).rejects.toMatchObject({code:'CONFLICT'});
  expect(invokeLLM).not.toHaveBeenCalled();
 });
 it('releases the claim and keeps saved metadata if model JSON is invalid',async()=>{
  memory.work.topic='亡羊补牢';memory.work.body=pandaBody;
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({topic:'错误',episode:0,scene:'life'}));
  vi.spyOn(console,'warn').mockImplementation(()=>{});
  await expect(authenticatedCaller().ai.identify({id:WORK_ID})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  expect(memory.work).toMatchObject({topic:'亡羊补牢',episode:null,body:pandaBody,status:'ready'});
 });
 it('completes transcribe -> identify -> generate within awaited requests',async()=>{
  memory.work.notes='';
  vi.mocked(transcribeVideo).mockResolvedValue('熊猫夫子带来《亡羊补牢》。'+completeNotes);
  expect(await authenticatedCaller().ai.transcribe({id:WORK_ID})).toEqual({transcript:'熊猫夫子带来《亡羊补牢》。'+completeNotes});
  expect(await authenticatedCaller().ai.identify({id:WORK_ID})).toEqual({topic:'亡羊补牢',episode:null});
  vi.mocked(invokeLLM).mockResolvedValue(modelResult(captionResult()));
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toEqual({needsInfo:false,warnings:[]});
  expect(memory.work.title).toContain('熊猫夫子课堂《亡羊补牢》');expect(memory.work.title).not.toContain('期');
  expect(memory.work.tags).toEqual(['熊猫夫子课堂','亡羊补牢','成语故事','儿童动画','亲子共学']);
  expect(memory.tables[getTableName(versions)]).toHaveLength(1);
 });
 it('blocks metadata and caption edits while an identify request is pending',async()=>{
  memory.work.notes='本期是《亡羊补牢》。'+completeNotes;
  let finish!:(value:Awaited<ReturnType<typeof invokeLLM>>)=>void;
  let markStarted!:()=>void;
  const started=new Promise<void>(resolve=>{markStarted=resolve;});
  vi.mocked(invokeLLM).mockImplementationOnce(()=>{markStarted();return new Promise(resolve=>{finish=resolve;});});
  const pending=authenticatedCaller().ai.identify({id:WORK_ID});await started;
  await expect(authenticatedCaller().works.info({id:WORK_ID,topic:'改主题',episode:null,platform:'抖音',notes:''})).rejects.toMatchObject({code:'CONFLICT'});
  await expect(authenticatedCaller().works.notes({id:WORK_ID,notes:'改说明'})).rejects.toMatchObject({code:'CONFLICT'});
  await expect(authenticatedCaller().works.save({id:WORK_ID,revision:0,title:'改标题',body:'改正文',tags:[]})).rejects.toMatchObject({code:'CONFLICT'});
  finish(modelResult({topic:'亡羊补牢',episode:null,scene:null}));await pending;
  expect(memory.work.topic).toBe('亡羊补牢');
 });
 it('does not let an expired identify request overwrite new metadata or reset newer state',async()=>{
  let finish!:(value:Awaited<ReturnType<typeof invokeLLM>>)=>void;
  let markStarted!:()=>void;
  const started=new Promise<void>(resolve=>{markStarted=resolve;});
  vi.mocked(invokeLLM).mockImplementationOnce(()=>{markStarted();return new Promise(resolve=>{finish=resolve;});});
  const pending=authenticatedCaller().ai.identify({id:WORK_ID});await started;
  memory.work.updatedAt=Date.now()-PROCESSING_LEASE_MS-1;
  await authenticatedCaller().works.info({id:WORK_ID,topic:'新主题',episode:9,platform:'抖音',notes:'新的说明'});
  finish(modelResult({topic:'旧主题',episode:null,scene:null}));
  await expect(pending).rejects.toMatchObject({code:'CONFLICT'});
  expect(memory.work).toMatchObject({topic:'新主题',episode:9,notes:'新的说明',status:'draft'});
 });
 it('converts model plot-entry refusals to honest usable basic copy rather than blocking',async()=>{
  vi.mocked(invokeLLM).mockResolvedValue(modelResult({title:'',body:'',tags:[],summary:'',needsInfo:true,warnings:['请补充故事结果。']}));
  expect(await authenticatedCaller().ai.generate({id:WORK_ID})).toMatchObject({needsInfo:false});
  expect(memory.work).toMatchObject({status:'ready',revision:1});
  expect(memory.work.body).not.toBe('');expect(memory.work.summary).toContain('基础文案');
  expect(memory.work.warnings.join(' ')).not.toMatch(/补充|缺少|剧情/);
  expect(memory.work.body).not.toMatch(/小羊|修好羊圈|南郭|偷偷溜走/);
  expect(memory.tables[getTableName(versions)]).toHaveLength(1);
 });
 it('requires explicit overwrite and preserves old copy/version on generation failure',async()=>{
  memory.work.body=pandaBody;memory.work.title='旧标题';memory.work.status='ready';memory.work.revision=2;
  await expect(authenticatedCaller().ai.generate({id:WORK_ID})).rejects.toMatchObject({code:'CONFLICT'});
  expect(invokeLLM).not.toHaveBeenCalled();
  vi.mocked(invokeLLM).mockRejectedValue(new Error('mock provider unavailable'));vi.spyOn(console,'warn').mockImplementation(()=>{});
  await expect(authenticatedCaller().ai.generate({id:WORK_ID,overwrite:true,revision:2})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR'});
  expect(memory.work).toMatchObject({title:'旧标题',body:pandaBody,status:'ready',revision:2});
  expect(memory.tables[getTableName(versions)]).toHaveLength(0);
 });
 it('lets an admin approve saved video+caption without a cover, still requiring ready state',async()=>{
  memory.setRole('admin');memory.work.body=pandaBody;memory.work.title='已存标题';memory.work.status='ready';
  expect(await authenticatedCaller().works.approve({id:WORK_ID,revision:0})).toEqual({success:true});
  expect(memory.work.status).toBe('approved');expect(memory.work.coverId).toBeNull();
  await expect(authenticatedCaller().works.approve({id:WORK_ID,revision:0})).rejects.toMatchObject({code:'BAD_REQUEST'});
 });
 it('still rejects approval without saved caption or admin permission',async()=>{
  await expect(authenticatedCaller().works.approve({id:WORK_ID,revision:0})).rejects.toMatchObject({code:'FORBIDDEN'});
  memory.setRole('admin');memory.work.status='ready';
  await expect(authenticatedCaller().works.approve({id:WORK_ID,revision:0})).rejects.toMatchObject({code:'BAD_REQUEST'});
 });
});
