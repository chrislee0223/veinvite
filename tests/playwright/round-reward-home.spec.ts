import {expect,test,type Page} from '@playwright/test';

const wallet='0x'+'1'.repeat(40);
const b3=(n:number)=>String(BigInt(n)*10n**18n);
const later=()=>new Date(Date.now()+86400000).toISOString();
const breakdown=[{category:'onboarding',baseClaimWei:b3(27)},{category:'active',baseClaimWei:b3(9)}];

// Every application request is answered here. No wallet, provider or database is used.
async function home(page:Page,locale:string,state:{notice:unknown;seen:number[];claimed:number;history:(before:string|null)=>unknown;closes:string}) {
  await page.addInitScript(value=>localStorage.setItem('veinvite-language',value),locale);
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    return path==='/api/notifications/history'?route.fulfill({json:{items:[],unreadCount:0,nextCursor:null}}):
      path==='/api/notifications'?route.fulfill({json:{notification:null,notifications:[],unreadCount:0}}):
      path==='/api/invites'?route.fulfill({json:{invites:[]}}):
      route.fulfill({status:503,json:{error:'not used'}});
  });
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    const request=route.request(),query=new URL(request.url()).searchParams;
    if(request.method()==='POST') {
      const body=request.postDataJSON();
      expect(body.wallet).toBe(wallet);
      if(body.component==='SEEN') {
        state.seen.push(body.round);
        if(state.notice) state.notice={...state.notice as object,seen:true};
      } else {state.claimed++; state.notice=null;}
      return route.fulfill({json:{result:'OK'}});
    }
    const panel=query.get('panel');
    if(panel==='notice') return route.fulfill({json:{notice:state.notice}});
    if(panel==='history') {
      const page=state.history(query.get('before'));
      return page?route.fulfill({json:page}):route.fulfill({status:503,json:{result:'UNAVAILABLE'}});
    }
    if(panel==='pool'||panel==='ranks'||panel==='stats') return route.fulfill({status:503,json:{result:'UNAVAILABLE'}});
    return route.fulfill({json:{rows:[],after:null,waiting:0,rounds:[{round:128,closes:state.closes,base:b3(36),
      state:state.claimed?'RESERVED':'OPEN',breakdown,offers:[]}]}});
  });
  await page.goto('/qa/render?scenario=round-reward-home-v2&locale='+locale);
}
const start=()=>{const closes=later();return {closes,seen:[] as number[],claimed:0,history:()=>({rows:[],next:null}),
  notice:{round:128,closes,base:b3(36),breakdown,seen:false} as unknown};};

for(const locale of ['ko','en']) for(const width of [320,390]) {
  test(`claim notice leads to the claim and disappears / ${locale} / ${width}`,async({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width,height:640});
    const state=start();
    await home(page,locale,state);
    const bell=page.locator('.notificationHistoryBell');
    await expect(bell.locator('.notificationHistoryBadge')).toHaveText('1');
    expect(state.seen).toEqual([]);
    if(width===390) {
      await page.locator('nav button').nth(1).click();
      await expect(page.locator('#round-rewards')).toHaveCount(0);
    }
    await bell.click();
    const notice=page.getByRole('dialog').getByRole('region',{name:ko?/라운드 보상을 받을/:/rewards are ready/});
    await expect(notice).toContainText('27.00 B3TR');
    await expect(notice).toContainText('9.00 B3TR');
    await expect(notice).toContainText('36.00 B3TR');
    await expect(notice).toContainText(ko?'미수령 보상은 다음 라운드 전체 참여자 보상 풀로 돌아가요':'Unclaimed rewards return to the shared pool');
    expect(await notice.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await expect(bell.locator('.notificationHistoryBadge')).toHaveCount(0);
    await expect.poll(()=>state.seen).toEqual([128]);
    await page.screenshot({path:`test-results/notice-${locale}-${width}.png`});
    await notice.getByRole('button',{name:ko?'보상 받으러 가기':'Go to claim'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const claim=page.getByRole('button',{name:ko?'한 번에 수령':'Claim all'});
    await expect(claim).toBeInViewport();
    // The button must look like one: styles of the home card do not reach it by themselves.
    expect(await claim.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgb(252, 193, 1)');
    expect((await claim.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await claim.click();
    await expect(page.locator('#round-rewards')).toContainText(ko?'지급 처리 중':'Payment processing');
    await bell.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(state.seen).toEqual([128]);
    expect(state.claimed).toBe(1);
  });
}

test('the deadline removes an open notice without a new answer',async({page})=>{
  const state=start();
  state.closes=new Date(Date.now()+9000).toISOString();
  state.notice={round:128,closes:state.closes,base:b3(36),breakdown,seen:false};
  await home(page,'ko',state);
  await page.locator('.notificationHistoryBell').click();
  const notice=page.getByRole('region',{name:/라운드 보상을 받을/});
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0,{timeout:12000});
});

test('payment history pages, shows the X share and recovers from a failed read',async({page})=>{
  await page.setViewportSize({width:320,height:700});
  const tx='0x'+'a'.repeat(64),xtx='0x'+'b'.repeat(64);
  const row=(round:number)=>({round,paidAt:'2026-12-20T03:00:00Z',base:b3(36),received:b3(36),tx,breakdown,shares:[] as unknown[]});
  let broken=true;
  const asked:(string|null)[]=[];
  const state=start();
  state.notice=null;
  await home(page,'ko',{...state,history:before=>{
    asked.push(before);
    if(broken) return null;
    if(before) return {rows:[row(117)],next:null};
    return {next:118,rows:[
      {...row(127),received:b3(40),shares:[{category:'round',amount:b3(4),state:'PAID',paidAt:'2026-12-22T03:00:00Z',tx:xtx}]},
      {...row(126),tx:null,shares:[{category:'round',amount:b3(4),state:'RETURNED',paidAt:null,tx:null}]}]};
  }});
  await expect(page.locator('#round-rewards')).toBeVisible();
  // The first read failed. That does not prove an empty history, so the list stays.
  await page.getByText('보상 받은 내역').click();
  const history=page.getByRole('region',{name:'보상 받은 내역'});
  await expect(history).toContainText('내역을 불러오지 못했어요');
  broken=false;
  await history.getByRole('button',{name:'다시 불러오기'}).click();
  await expect(history).toContainText('받은 금액 40.00 B3TR');
  await expect(history).toContainText('X 공유');
  await expect(history).toContainText('보상 풀로 반환');
  await expect(history.getByRole('link')).toHaveCount(2);
  await expect(history.getByRole('link').nth(1)).toHaveAttribute('href',new RegExp(xtx));
  await history.getByRole('button',{name:'이전 내역 더 보기'}).click();
  await expect(history.locator('article')).toHaveCount(3);
  await expect(history).toContainText('117라운드');
  await expect(history.getByRole('button',{name:'이전 내역 더 보기'})).toHaveCount(0);
  expect(asked.at(-1)).toBe('118');
  expect(await history.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await history.screenshot({path:'test-results/history-ko.png'});
});

test('the payment history appears with the first payment, never as an empty list',async({page})=>{
  let paid=false;
  const asked:(string|null)[]=[];
  const state={...start(),notice:null,history:(before:string|null)=>{
    asked.push(before);
    return {rows:paid?[{round:128,paidAt:'2026-12-20T03:00:00Z',base:b3(36),received:b3(36),tx:null,breakdown,shares:[]}]:[],next:null};
  }};
  await home(page,'ko',state);
  await expect(page.locator('#round-rewards article')).toHaveCount(1);
  await expect.poll(()=>asked.length).toBeGreaterThan(0);
  await expect(page.getByText('보상 받은 내역')).toHaveCount(0);
  paid=true;
  await page.locator('#round-rewards article button').first().click();
  await page.getByText('보상 받은 내역').click();
  await expect(page.getByRole('region',{name:'보상 받은 내역'})).toContainText('36.00 B3TR');
});
