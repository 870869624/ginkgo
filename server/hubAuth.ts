import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { members, works, assets } from "../drizzle/schema";
import { getDb } from "./db";
import { protectedProcedure } from "./_core/trpc";
export async function database() {
  const db=await getDb(); if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"数据服务暂不可用，请稍后重试"}); return db;
}
export async function membership(user:{id:number;openId:string;role?:"user"|"admin"}) {
  const db=await database();
  let member=(await db.select().from(members).where(eq(members.userId,user.id)).limit(1))[0] ?? null;
  // 管理员身份以 users.role 为准（初始化管理员时可能还没有 members 记录）。
  if(user.role==="admin"&&(!member||member.role!=="admin")){
    await db.insert(members).values({userId:user.id,role:"admin",joinedAt:Date.now()}).onDuplicateKeyUpdate({set:{role:"admin"}});
    member=(await db.select().from(members).where(eq(members.userId,user.id)).limit(1))[0] ?? null;
  }
  return member;
}
export const memberProcedure=protectedProcedure.use(async({ctx,next})=>{
  const member=await membership(ctx.user);
  if(!member) throw new TRPCError({code:"FORBIDDEN",message:"请通过管理员的邀请链接加入团队"});
  return next({ctx:{...ctx,member}});
});
export const adminProcedure=memberProcedure.use(({ctx,next})=>{
  if(ctx.member.role!=="admin") throw new TRPCError({code:"FORBIDDEN",message:"此操作仅管理员可用"});
  return next({ctx});
});
export function canAccess(creatorId:number,userId:number,isAdmin:boolean) {return isAdmin||creatorId===userId;}
export async function accessibleWork(id:string,userId:number,isAdmin:boolean) {
  const db=await database(); const w=(await db.select().from(works).where(eq(works.id,id)).limit(1))[0];
  if(!w||!canAccess(w.creatorId,userId,isAdmin)) throw new TRPCError({code:"NOT_FOUND",message:"作品不存在或无权访问"});
  return w;
}
export async function accessibleAsset(id:string,user:{id:number;openId:string}) {
  const member=await membership(user); if(!member) throw new TRPCError({code:"FORBIDDEN",message:"无权访问"});
  const db=await database();const a=(await db.select().from(assets).where(eq(assets.id,id)).limit(1))[0];
  if(!a||a.status!=="ready") throw new TRPCError({code:"NOT_FOUND",message:"素材不存在"});
  if(a.workId) await accessibleWork(a.workId,user.id,member.role==="admin");
  else if(a.ownerId!==user.id) throw new TRPCError({code:"FORBIDDEN",message:"无权访问素材"});
  return a;
}
