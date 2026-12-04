import { z } from "zod";
import { randomUUID } from "node:crypto";
import { and,eq,isNull,desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { works,assets,versions,users } from "../drizzle/schema";
import { router } from "./_core/trpc";
import { database,memberProcedure,adminProcedure,accessibleWork } from "./hubAuth";
import { IP_IDS,IPS,PLATFORMS,normalizeTags } from "../shared/ipRules";
import { assertWorkIdle,nextWorkTime,requireWorkUpdate,snapshotWhere } from "./workState";
const idInput=z.object({id:z.string().uuid()});
export const workRouter=router({
  list:memberProcedure.query(async({ctx})=>{
    const db=await database(); const rows=await db.select({work:works,creator:users.name}).from(works).leftJoin(users,eq(works.creatorId,users.id)).where(ctx.member.role==='admin'?undefined:eq(works.creatorId,ctx.user.id)).orderBy(desc(works.updatedAt)).limit(500);
    return rows.map(r=>({...r.work,creator:r.creator}));
  }),
  get:memberProcedure.input(idInput).query(async({ctx,input})=>{
    const w=await accessibleWork(input.id,ctx.user.id,ctx.member.role==='admin');
    const db=await database();const history=await db.select().from(versions).where(eq(versions.workId,w.id)).orderBy(desc(versions.revision)).limit(20);
    return {...w,history};
  }),
  create:memberProcedure.input(z.object({id:z.string().uuid(),ip:z.enum(IP_IDS),episode:z.number().int().positive().max(9999).nullable(),topic:z.string().trim().min(1).max(240),scene:z.enum(['life','car']),platform:z.enum(PLATFORMS),notes:z.string().max(30000),videoId:z.string().uuid(),coverId:z.string().uuid().nullable(),duration:z.number().int().positive().max(86400).nullable()})).mutation(async({ctx,input})=>{
    const db=await database(); const existing=(await db.select().from(works).where(eq(works.id,input.id)).limit(1))[0];
    if(existing) {await accessibleWork(existing.id,ctx.user.id,ctx.member.role==='admin');return {id:existing.id};}
    if(!(IPS[input.ip].platforms as readonly string[]).includes(input.platform)) throw new TRPCError({code:'BAD_REQUEST',message:'此IP暂不支持所选平台'});
    return db.transaction(async tx=>{
      for(const [id,kind] of [[input.videoId,'video'],[input.coverId,'cover']] as const) {
        if(!id)continue;
        const a=(await tx.select().from(assets).where(and(eq(assets.id,id),eq(assets.ownerId,ctx.user.id),eq(assets.status,'ready'),eq(assets.kind,kind),isNull(assets.workId))).limit(1))[0];
        if(!a)throw new TRPCError({code:'BAD_REQUEST',message:'素材未上传完整，或已关联其他作品'});
        const [claimed]=await tx.update(assets).set({workId:input.id}).where(and(eq(assets.id,id),isNull(assets.workId)));
        if(claimed.affectedRows!==1)throw new TRPCError({code:'CONFLICT',message:'素材已被使用'});
      }
      await tx.insert(works).values({...input,creatorId:ctx.user.id,title:'',body:'',tags:[],warnings:[],createdAt:Date.now(),updatedAt:Date.now()});
      return {id:input.id};
    });
  }),
  save:memberProcedure.input(z.object({id:z.string().uuid(),revision:z.number().int(),title:z.string().max(1000),body:z.string().max(20000),tags:z.array(z.string().max(80)).max(12)})).mutation(async({ctx,input})=>{
    const w=await accessibleWork(input.id,ctx.user.id,ctx.member.role==='admin'); const db=await database();
    assertWorkIdle(w);
    if(input.revision!==w.revision)throw new TRPCError({code:'CONFLICT',message:'版本已变化，请刷新后再保存'});
    return db.transaction(async tx=>{
      const revision=input.revision+1;const tags=normalizeTags(input.tags);const status=input.title.trim()&&input.body.trim()?'ready':'draft';
      const [r]=await tx.update(works).set({title:input.title,body:input.body,tags,status,revision,updatedAt:nextWorkTime(w)}).where(snapshotWhere(w));
      if(r.affectedRows!==1)throw new TRPCError({code:'CONFLICT',message:'作品已被其他人更新，请刷新后再保存，避免覆盖修改'});
      await tx.insert(versions).values({workId:w.id,revision,authorId:ctx.user.id,source:'manual',title:input.title,body:input.body,tags,createdAt:Date.now()});return {revision};
    });
  }),
  info:memberProcedure.input(z.object({id:z.string().uuid(),topic:z.string().max(240),episode:z.number().int().min(1).max(9999).nullable(),platform:z.enum(PLATFORMS),notes:z.string().max(30000)})).mutation(async({ctx,input}):Promise<{success:true}>=>{
    const w=await accessibleWork(input.id,ctx.user.id,ctx.member.role==='admin');
    assertWorkIdle(w);
    const ip=IPS[w.ip as keyof typeof IPS];
    if(!ip||!(ip.platforms as readonly string[]).includes(input.platform))throw new TRPCError({code:'BAD_REQUEST',message:'此IP暂不支持所选平台'});
    const db=await database();
    const [r]=await db.update(works).set({topic:input.topic.trim()||'待识别作品',episode:input.episode,platform:input.platform,notes:input.notes,status:w.body?'ready':'draft',warnings:[],updatedAt:nextWorkTime(w)}).where(snapshotWhere(w));
    requireWorkUpdate(r.affectedRows);
    return {success:true};
  }),
  notes:memberProcedure.input(z.object({id:z.string().uuid(),notes:z.string().max(30000)})).mutation(async({ctx,input})=>{
    const w=await accessibleWork(input.id,ctx.user.id,ctx.member.role==='admin'); const db=await database();
    assertWorkIdle(w);
    const [r]=await db.update(works).set({notes:input.notes,status:w.body?'ready':'draft',updatedAt:nextWorkTime(w)}).where(snapshotWhere(w));
    requireWorkUpdate(r.affectedRows);return {success:true};
  }),
  approve:adminProcedure.input(z.object({id:z.string().uuid(),revision:z.number().int()})).mutation(async({ctx,input})=>{
    const w=await accessibleWork(input.id,ctx.user.id,true);
    if(!w.title.trim()||!w.body.trim())throw new TRPCError({code:'BAD_REQUEST',message:'请先完成文案'});
    if(!w.videoId)throw new TRPCError({code:'BAD_REQUEST',message:'请先上传视频'});
    if(w.status!=='ready')throw new TRPCError({code:'BAD_REQUEST',message:'当前版本还未准备就绪，请先生成或保存文案'});
    const db=await database();const [r]=await db.update(works).set({status:'approved',updatedAt:nextWorkTime(w)}).where(and(snapshotWhere(w),eq(works.revision,input.revision)));
    if(r.affectedRows!==1)throw new TRPCError({code:'CONFLICT',message:'版本已变化，请刷新后确认'});return {success:true};
  }),
  attachCover:memberProcedure.input(z.object({id:z.string().uuid(),assetId:z.string().uuid()})).mutation(async({ctx,input})=>{
    const w=await accessibleWork(input.id,ctx.user.id,ctx.member.role==='admin');const db=await database();
    assertWorkIdle(w);
    return db.transaction(async tx=>{
      const [r]=await tx.update(assets).set({workId:w.id}).where(and(eq(assets.id,input.assetId),eq(assets.ownerId,ctx.user.id),eq(assets.kind,'cover'),eq(assets.status,'ready'),isNull(assets.workId)));
      if(r.affectedRows!==1)throw new TRPCError({code:'BAD_REQUEST',message:'封面无效或未上传完成'});
      const [updated]=await tx.update(works).set({coverId:input.assetId,status:w.body?'ready':'draft',updatedAt:nextWorkTime(w)}).where(snapshotWhere(w));
      requireWorkUpdate(updated.affectedRows);return {success:true};
    });
  }),
});
