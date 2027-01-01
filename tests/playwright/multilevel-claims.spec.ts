import {expect,test} from '@playwright/test';

for (const locale of ['ko','en']) {
  test('five-level Claim and X share on mobile / '+locale,async ({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width:360,height:780});
    const wallet='0x'+'1'.repeat(40);
    const row={
      key:'example-entitlement',round:132,category:'active',level:2,
      base:'9000000000000000001',x_share:'1000000000000000000',
      state:null as string|null,x_state:null as string|null,
      shareUrl:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=example',
      x_deadline:'2030-01-02T00:00:00Z',x_check_at:'2030-01-03T00:00:00Z',
    };
    const requests:string[]=[];
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      const request=route.request();
      if (request.method()==='GET') {
        expect(new URL(request.url()).searchParams.get('wallet')).toBe(wallet);
        await route.fulfill({json:{rows:[row],after:null}});
        return;
      }
      const body=request.postDataJSON();
      expect(body.wallet).toBe(wallet);
      expect(body.entitlementKey).toBe(row.key);
      requests.push(body.component);
      if (body.component==='BASE') row.state='READY';
      else row.x_state=body.postUrl?'HOLDING':'READY';
      await route.fulfill({json:{result:'RESERVED'}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const section=page.getByRole('region',{name:ko?'5단계 보상':'Five-level rewards'});
    await expect(section).toContainText('9.000000000000000001 B3TR');
    await expect(section).toContainText('1 B3TR');
    await section.getByRole('button',{name:ko?'기본 보상 수령 신청':'Claim base reward'}).click();
    await expect(section).toContainText(ko?'수령 신청 접수':'Claim requested');
    await expect(section.locator('form')).toHaveCount(0);
    row.state='CONFIRMED';
    row.x_state='OFFERED';
    await section.getByRole('button',{name:ko?'보상 새로고침':'Refresh rewards'}).click();
    await section.getByLabel(ko?'X 게시물 주소':'X post URL').fill('https://x.com/example/status/123');
    expect(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await section.getByRole('button',{name:ko?'게시물 등록':'Submit post'}).click();
    await section.getByRole('button',{name:ko?'X 보상 확인':'Check X reward'}).click();
    await expect(section).toContainText(ko?'X 보상 지급 대기':'X reward Queued');
    expect(requests).toEqual(['BASE','X','X']);
  });
}

for(const locale of ['ko','en']) {
  test('one base request and one X post for the round / '+locale,async ({page})=>{
    const ko=locale==='ko';
    const wallet='0x'+'1'.repeat(40);
    await page.setViewportSize({width:360,height:780});
    const breakdown=['onboarding','active','leader'].map((category,i)=>({
      category,baseClaimWei:String(BigInt(9*(i+1))*10n**18n),xShareHeldWei:String(BigInt(i+1)*10n**18n),
    }));
    const offers=[{category:'round',token:'token0',link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=token0',
      amount:String(6n*10n**18n),deadline:'2030-01-01T00:00:00Z',state:'OFFERED'}];
    let state='OPEN';
    let arrived=false;
    let requests=0;
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      if(route.request().method()==='POST'){
        expect(route.request().postDataJSON()).toEqual({wallet,component:'BASE',round:128});
        state='RESERVED'; requests++;
        await route.fulfill({json:{result:'RESERVED'}});return;
      }
      await route.fulfill({json:{after:null,rows:[],rounds:[{round:128,base:'54000000000000000000',
        state,arrived,breakdown,friends:{onboarding:2,direct:2,active:3},offers:arrived||state==='CONFIRMED'?offers:[]}]}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const card=page.getByRole('region',{name:ko?'라운드 보상':'Round rewards'});
    await expect(card).toContainText('54.00 B3TR');
    await expect(card.getByRole('button')).toHaveCount(1);
    await expect(card).toContainText(ko?'이번 라운드가 끝나기 전에':'Claim before this round ends');
    await expect(card.getByText(ko?'X에 공유하면 추가 보상':'Extra for sharing on X')).toHaveCount(1);
    await expect(card).toContainText('+6.00 B3TR');
    await expect(card.getByRole('link')).toHaveCount(0);
    await card.getByRole('button',{name:ko?'한 번에 수령':'Claim all'}).click();
    await expect(card).toContainText(ko?'지급 처리 중':'Payment processing');
    await expect(card.getByRole('button',{name:ko?'한 번에 수령':'Claim all'})).toHaveCount(0);
    await expect(card.locator('form')).toHaveCount(0);
    // The coins reach the wallet long before the final confirmation.
    arrived=true;
    await expect(card).toContainText(ko?'지갑에 도착했어요':'Arrived in your wallet',{timeout:12000});
    await expect(card).not.toContainText(ko?'지급 처리 중':'Payment processing');
    // Sharing is open at once. It does not wait for the final confirmation.
    await expect(card.getByRole('link',{name:ko?'X에 공유':'Share on X'})).toHaveCount(1);
    await expect(card).not.toContainText(ko?'최종 확인':'Final confirmation');
    arrived=false; state='CONFIRMED';
    const poll=await page.waitForRequest(r=>new URL(r.url()).searchParams.get('panel')==='payments',{timeout:12000});
    expect(poll.method()).toBe('GET');
    await expect(card).toContainText(ko?'지급 완료':'Payment complete',{timeout:12000});
    // Posts are found automatically. There is nothing to submit.
    await expect(card.getByRole('link',{name:ko?'X에 공유':'Share on X'})).toHaveCount(1);
    await expect(card.locator('form, input')).toHaveCount(0);
    await expect(card).toContainText(ko?'자동으로 찾아 확인하며':'Posts are found automatically');
    const link=card.getByRole('link',{name:ko?'X에 공유':'Share on X'});
    await expect(link).toContainText('+6.00 B3TR');
    const intent=new URL((await link.getAttribute('href'))!);
    expect(intent.origin+intent.pathname).toBe('https://x.com/intent/post');
    await card.locator('summary').click();
    for(const part of ['Round leader on @Veinvite','2 new friends','3 active friends','54.00 #B3TR','Round 128',offers[0].link]) {
      expect(intent.searchParams.get('text')).toContain(part);
      await expect(card.locator('details')).toContainText(part);
    }
    expect(requests).toBe(1);
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });
}

for (const locale of ['ko','en']) {
  test('round pool, activity denominator, leaderboard isolation / '+locale,async ({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width:360,height:780});
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      const q=new URL(route.request().url()).searchParams;
      if(q.get('panel')==='stats'){
        await route.fulfill({json:{round:128,qualified:true,closes:'2030-01-01',poolState:'READY',levels:[
          {depth:1,total:120,blocked:0,active:40,eligible:100,estimate:'7000000000000000000'},
        ]}});
      } else {
        const country=q.get('country')==='1';
        await route.fulfill({json:{round:128,rows:[{id:country?'KR':'0x'+'2'.repeat(40),
          rank:1,invited:3,active:5,total:'9000000000000000000',onboarding:'9000000000000000000',
          activity:'0',leader:'0'}]}});
      }
    });
    await page.goto('/qa/render?scenario=reward-panels-v2&locale='+locale);
    const pool=page.getByRole('region',{name:ko?'이번 라운드 보상 풀':'Round reward pool'});
    await expect(pool).toContainText('1000.00 B3TR');
    await pool.locator('summary').first().click();
    await expect(pool).toContainText('189.00 B3TR');
    await pool.locator('summary').nth(1).click();
    await expect(pool.locator('details[open]')).toHaveCount(1);
    // Size and active people lead; the rate and the blocked ones open with the explanation.
    const lead=page.locator('dl').first();
    await expect(lead).toContainText('120');
    await expect(lead).toContainText('40');
    const counts=page.locator('details > dl');
    await expect(counts).toBeHidden();
    // 40 of the 100 users who were already here; the 20 new ones are explained, not counted.
    await page.locator('details',{has:page.locator('dl')}).locator('summary').click();
    await expect(counts).toBeVisible();
    await expect(counts).toContainText('40%');
    await expect(page.getByText(ko?'새로 들어온 유저를 빼고':'leaves out users who joined')).toBeVisible();
    await page.getByRole('button',{name:ko?'전체 기간':'All time'}).click();
    await expect(page.locator('tbody')).toContainText('9.00');
    // Total first with its unit, then the two counts, all in view without moving the table sideways.
    await expect(page.locator('th').nth(2)).toHaveText(ko?'총보상 (B3TR)':'Total (B3TR)');
    await expect(page.locator('th')).toHaveCount(5);
    expect(await page.locator('div:has(> table)').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    // Pressing a row shows where its amount came from, and nothing earned is a dash.
    await page.locator('td button[aria-expanded]').first().click();
    await expect(page.locator('td dl dd')).toHaveText([/^9\.00/,'–','–']);
    await page.getByRole('button',{name:ko?'국가별':'Countries'}).click();
    await expect(page.locator('tbody')).toContainText(ko?'대한민국':'South Korea');
    await expect(page.locator('table')).not.toContainText('B3TR');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  });
}

test('one X connection for the round',async ({page})=>{
  const connectUrl='/api/rewards/x-promotion/x-connect/start?inviteCode=ml%3Atoken0';
  const breakdown=['onboarding','active','leader'].map(category=>({category,baseClaimWei:'9000000000000000000'}));
  const offers=[{category:'round',token:'token0',amount:'3000000000000000000',deadline:'2030-01-01T00:00:00Z',state:'OFFERED'}];
  await page.route('**/api/rewards/multilevel/claims*',route=>route.fulfill({json:{rows:[],after:null,
    rounds:[{round:128,base:'27000000000000000000',state:'CONFIRMED',breakdown,offers,connectUrl}]}}));
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  await expect(card.getByRole('link',{name:'X 계정 연결'})).toHaveAttribute('href',connectUrl);
  await expect(card.getByRole('link')).toHaveCount(1);
  await expect(card.locator('form')).toHaveCount(0);
});

for(const locale of ['ko','en']){
  test('a found X post is paid without any action from the user / '+locale,async({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width:360,height:780});
    const breakdown=['onboarding','active','leader'].map(category=>({category,baseClaimWei:'9000000000000000000'}));
    const amount='3000000000000000000';
    let state:'HOLDING'|'QUEUED'|'PAID'='HOLDING';
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      expect(route.request().method()).toBe('GET');
      const offers=state!=='HOLDING'?[]:[{category:'round',state,token:'same-post',amount,
        deadline:'2020-01-01T00:00:00Z',checkAt:'2020-01-02T00:00:00Z'}];
      const results=state==='HOLDING'?[]:[{category:'round',state,amount}];
      return route.fulfill({json:{rows:[],after:null,rounds:[{round:128,state:'CONFIRMED',
        base:'27000000000000000000',breakdown,offers,shareResults:results}]}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const card=page.getByRole('region',{name:ko?'라운드 보상':'Round rewards'});
    await expect(card).toContainText(ko?'게시물 확인 완료':'Post found');
    await expect(card).not.toContainText(ko?'X 보상 지급 완료':'X reward paid');
    await expect(card.locator('form, a, input, button')).toHaveCount(0);
    // A held post takes a day. Its result is there at the next visit, and a payment on its way is followed.
    state='QUEUED';
    await page.reload();
    await expect(card).toContainText(ko?'X 보상 지급 대기':'X reward pending payment',{timeout:12000});
    await expect(card).not.toContainText(ko?'게시물 확인 완료':'Post found');
    await expect(card).toContainText('27.00 B3TR');
    state='PAID';
    await expect(card).toContainText(ko?'X 보상 지급 완료':'X reward paid',{timeout:12000});
    await expect(card).not.toContainText(ko?'X 보상 지급 대기':'X reward pending payment');
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });
}

for(const locale of ['ko','en']){
  test('a delayed X check leaves the base paid and explains a returned extra of another round / '+locale,async({page})=>{
    const ko=locale==='ko';
    const amount='1000000000000000000';
    await page.setViewportSize({width:360,height:780});
    const row={state:'CONFIRMED',base:'27000000000000000000',offers:[] as unknown[],shareResults:[] as unknown[],
      breakdown:['onboarding','active','leader'].map(category=>({category,baseClaimWei:'9000000000000000000'}))};
    await page.route('**/api/rewards/multilevel/claims*',route=>route.fulfill({json:{rows:[],after:null,rounds:[
      {...row,round:130,offers:[{category:'round',token:'original',state:'HOLDING',amount,review:true,
        deadline:'2025-01-01T00:00:00Z',checkAt:'2025-01-02T00:00:00Z'}]},
      {...row,round:129,shareResults:[{category:'round',amount,state:'RETURNED',reason:'UNSHARED'}]},
      {...row,round:128,shareResults:[{category:'round',amount,state:'PAID'}]}]}}));
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const card=page.getByRole('region',{name:ko?'라운드 보상':'Round rewards'});
    await expect(card).toContainText('27.00 B3TR');
    await expect(card).toContainText(ko?'X 확인이 늦어지고 있어요':'X verification is delayed');
    await expect(card).toContainText(ko?'기한 내 공유 없음':'No qualifying share');
    await expect(card).toContainText(ko?'X 보상 지급 완료':'X reward paid');
    await expect(card.getByRole('button',{name:ko?'한 번에 수령':'Claim all'})).toHaveCount(0);
    await expect(card.locator('form, a, input')).toHaveCount(0);
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });
}

for(const locale of ['ko','en']){
  test('pool follows confirmation, read failure and a new round without a reload / '+locale,async({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width:360,height:780});
    await page.clock.install({time:new Date('2026-12-21T00:00:00Z')});
    // Let the app finish its startup animation and both first reads before advancing time.
    let phase='CHECKING',round=129;
    const wei=(v:number)=>String(BigInt(v)*10n**18n);
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      const stats=new URL(route.request().url()).searchParams.get('panel')==='stats';
      if(phase==='FAIL') return route.fulfill({status:503,body:'offline'});
      const closes=round===129?'2026-12-21T00:02:00Z':'2026-12-28T00:00:00Z';
      const amount=(n:number)=>phase==='READY'?wei(round===129?n:0):null;
      const expected=phase==='EXPECTED';
      await route.fulfill({json:stats?{round,closes,poolState:expected?'CHECKING':phase,qualified:true,
        levels:[{depth:1,total:1,active:1,eligible:1,blocked:0,estimate:expected?wei(2100):amount(2310)}]}:
        {round,closes,state:expected?'CHECKING':phase,successes:1,pool:amount(11000),expected:expected?wei(10000):null}});
    });
    await page.goto('/qa/render?scenario=pool-watch-v2&locale='+locale);
    const pool=page.getByRole('region',{name:ko?'이번 라운드 보상 풀':'Round reward pool'});
    const stats=page.locator('summary').filter({hasText:ko?'예상 친구 활동 보상':'Estimated friend activity reward'});
    await expect(pool).toContainText('129');
    const checking=ko?'보상 풀 확인 중':'Checking reward pool';
    const delayed=ko?'보상 풀 확인 지연 중':'Reward pool confirmation delayed';
    const retry=ko?'보상 풀 재확인 중':'Rechecking reward pool';
    for(const panel of [pool,stats]){
      await expect(panel).toContainText(checking);
      await expect(panel).not.toContainText('B3TR');
    }
    phase='FAIL';await page.clock.fastForward(16000);
    for(const panel of [pool,stats]) await expect(panel).toContainText(retry);
    phase='DELAYED';await page.clock.fastForward(16000);
    for(const panel of [pool,stats]) await expect(panel).toContainText(delayed);
    // The transfer is seen, but the chain still confirms it.
    phase='EXPECTED';await page.clock.fastForward(16000);
    await expect(pool.getByRole('status')).toHaveText('10000.00 B3TR'+(ko?'예상':'Estimated'));
    await expect(pool).toContainText('6000.00 B3TR');
    await expect(stats).toContainText('1890.00 B3TR');
    phase='READY';await page.clock.fastForward(16000);
    await expect(pool.getByRole('status')).toHaveText('11000.00 B3TR');
    for(const amount of [11000,6600,3300,1100]) await expect(pool).toContainText(amount+'.00 B3TR');
    await expect(stats).toContainText('2079.00 B3TR');
    round=130;phase='CHECKING';await page.clock.fastForward(121000);
    await expect(pool).toContainText('130');
    for(const panel of [pool,stats]){
      await expect(panel).toContainText(checking);
      await expect(panel).not.toContainText('B3TR');
    }
    phase='READY';await page.clock.fastForward(16000);
    await expect(pool.getByRole('status')).toHaveText('0.00 B3TR');
    await expect(stats).toContainText('0.00 B3TR');
  });
}

for(const locale of ['ko','en']){
  test('an open claim screen follows the round change without offering an expired claim / '+locale,async({page})=>{
    const ko=locale==='ko';
    await page.setViewportSize({width:360,height:780});
    await page.clock.install({time:new Date('2026-12-21T00:00:00Z')});
    const row=(round:number,closes:string,base:string)=>({round,closes,base,state:'OPEN',offers:[],
      breakdown:[{category:'onboarding',baseClaimWei:base,xShareHeldWei:'0'}]});
    const first=row(128,'2026-12-21T00:02:00Z','9000000000000000000');
    let rounds=[first],offline=false,posts=0;
    const visits:string[]=[];
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      if(route.request().method()==='POST'){posts++;return route.fulfill({status:404,json:{result:'UNAVAILABLE'}});}
      if(offline) return route.fulfill({status:503,json:{result:'CLAIM_UNAVAILABLE'}});
      visits.push(new URL(route.request().url()).searchParams.get('panel')??'visit');
      return route.fulfill({json:{rows:[],after:null,rounds}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const card=page.getByRole('region',{name:ko?'라운드 보상':'Round rewards'});
    const button=card.getByRole('button',{name:ko?'한 번에 수령':'Claim all'});
    const ended=page.getByText(ko?'128라운드 보상의 수령 기간이 끝났어요':'The claim period for round 128 has ended');
    await expect(card).toContainText('9.00 B3TR');
    await expect(button).toBeEnabled();

    // The deadline passes while the server cannot be read. The old claim is not offered.
    offline=true;await page.clock.fastForward(121000);
    await expect(card).toContainText(ko?'수령 상태를 확인하고 있어요':'Checking your claim status');
    await expect(button).toHaveCount(0);
    // A server that still accepts the claim wins over a fast device clock.
    offline=false;await page.clock.fastForward(61000);
    await expect(button).toBeEnabled();
    // Claiming just after the server closed the round reads the ledger instead of failing.
    rounds=[];await button.click();
    await expect(ended).toBeVisible();
    await expect(card).toHaveCount(0);
    expect(posts).toBe(1);

    // The next round opens later, without a reload and without counting another visit.
    const before=visits.length;
    rounds=[row(129,'2026-12-28T00:00:00Z','18000000000000000000')];
    await page.clock.fastForward(301000);
    await expect(card).toContainText('18.00 B3TR');
    await expect(button).toBeEnabled();
    await expect(ended).toHaveCount(0);
    // Background reads never count as a visit. The payment history is read again with the cards.
    expect(visits.slice(before).every(panel=>panel==='payments'||panel==='history')).toBe(true);
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });

  test('rankings without a current projection are not displayed as an empty round / '+locale,async({page})=>{
    const ko=locale==='ko';
    await page.clock.install({time:new Date('2026-12-21T00:00:00Z')});
    let ready=false;
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      const panel=new URL(route.request().url()).searchParams.get('panel');
      if(panel!=='ranks'||!ready) return route.fulfill({status:503,json:{result:'UNAVAILABLE'}});
      return route.fulfill({json:{round:129,closes:'2026-12-28T00:00:00Z',rows:[]}});
    });
    await page.goto('/qa/render?scenario=reward-panels-v2&locale='+locale);
    const empty=page.getByText(ko?'아직 실적이 없어요.':'No results yet.');
    await expect(page.getByText(ko?'순위를 확인하고 있어요':'Checking rankings')).toBeVisible();
    await expect(empty).toHaveCount(0);
    ready=true;await page.clock.fastForward(61000);
    await expect(empty).toBeVisible();
  });
}

test('a lost 503 answer reconciles the accepted round automatically without another POST',async ({page})=>{
  let state='OPEN',requests=0,reads=0;
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    if(route.request().method()==='POST'){
      state='CONFIRMED';requests++;
      await route.fulfill({status:503,json:{}});return;
    }
    const panel=new URL(route.request().url()).searchParams.get('panel');
    if(panel==='history') return route.fulfill({json:{rows:[],next:null}});
    reads++;
    const common={base:'9000000000000000000',offers:[],
      breakdown:[{category:'active',baseClaimWei:'9000000000000000000',xShareHeldWei:'0'}]};
    await route.fulfill({json:{after:null,rows:[],rounds:[{...common,round:128,state},{...common,round:129,state:'OPEN'}]}});
  });
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  const target=card.locator('article').filter({hasText:'128'});
  await target.getByRole('button',{name:'한 번에 수령'}).click();
  await expect(target).toContainText('지급 완료');
  await expect(target.getByRole('button')).toHaveCount(0);
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByRole('button',{name:'한 번에 수령'})).toHaveCount(1);
  expect(requests).toBe(1);
  expect(reads).toBeGreaterThanOrEqual(2);
});

for(const delivery of ['timeout','disconnect'] as const){
  test('an accepted claim with a lost '+delivery+' answer stays locked until the fresh read completes',async ({page})=>{
    await page.clock.install();
    let posts=0,reads=0;
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      if(route.request().method()==='POST'){
        posts++;
        if(delivery==='disconnect') await route.abort('failed');
        return;
      }
      if(new URL(route.request().url()).searchParams.get('panel')==='history') return route.fulfill({json:{rows:[],next:null}});
      if(posts){reads++;await gate;}
      await route.fulfill({json:{after:null,rows:[],rounds:[{round:128,base:'9000000000000000000',
        state:posts?'RESERVED':'OPEN',offers:[],breakdown:[{category:'active',baseClaimWei:'9000000000000000000'}]}]}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
    const card=page.getByRole('region',{name:'라운드 보상'});
    await card.getByRole('button',{name:'한 번에 수령'}).click();
    await expect(card.getByRole('button',{name:'지급 처리 중'})).toBeDisabled();
    if(delivery==='timeout') await page.clock.fastForward(21000);
    await expect.poll(()=>reads).toBe(1);
    await expect(card.getByRole('button',{name:'지급 처리 중'})).toBeDisabled();
    await expect(card.getByRole('alert')).toHaveCount(0);
    release();
    await expect(card.getByRole('button',{name:'한 번에 수령'})).toHaveCount(0);
    await expect(card.getByRole('button',{name:'지급 처리 중'})).toHaveCount(0);
    await expect(card.getByRole('status')).toContainText('지급 처리 중');
    await expect(card.getByRole('alert')).toHaveCount(0);
    expect(posts).toBe(1);
  });
}

test('a lost claim and failed read show unavailable, and the retry only reads the ledger',async ({page})=>{
  let posts=0,offline=true;
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    if(route.request().method()==='POST'){posts++;await route.abort('failed');return;}
    if(new URL(route.request().url()).searchParams.get('panel')==='history') return route.fulfill({json:{rows:[],next:null}});
    if(posts&&offline) return route.fulfill({status:503,json:{}});
    await route.fulfill({json:{after:null,rows:[],rounds:[{round:128,base:'9000000000000000000',
      state:posts?'CONFIRMED':'OPEN',offers:[],breakdown:[{category:'active',baseClaimWei:'9000000000000000000'}]}]}});
  });
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  await page.getByRole('button',{name:'한 번에 수령'}).click();
  await expect(page.getByText('보상 정보를 확인할 수 없어요.',{exact:true})).toBeVisible();
  await expect(page.getByText('처리하지 못했어요. 다시 확인해 주세요.',{exact:false})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'한 번에 수령'})).toHaveCount(0);
  offline=false;
  await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();
  await expect(page.getByRole('region',{name:'라운드 보상'})).toContainText('지급 완료');
  expect(posts).toBe(1);
});

test('a claim shows at once that it was pressed, and a connection that never answers ends',async ({page})=>{
  await page.clock.install();
  let held=true;
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    if(route.request().method()==='POST'){if(held) return;await route.fulfill({json:{result:'RESERVED'}});return;}
    await route.fulfill({json:{after:null,rows:[],rounds:[{round:128,base:'9000000000000000000',state:'OPEN',offers:[],
      breakdown:[{category:'active',baseClaimWei:'9000000000000000000',xShareHeldWei:'0'}]}]}});
  });
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  await card.getByRole('button',{name:'한 번에 수령'}).click();
  await expect(card.getByRole('button',{name:'지급 처리 중'})).toBeDisabled();
  await page.clock.fastForward(21000);
  held=false;
  await expect(card.getByRole('alert')).toContainText('처리하지 못했어요. 다시 확인해 주세요.');
  await expect(card.getByRole('button',{name:'한 번에 수령'})).toBeEnabled();
});

for (const mode of ['paste','search'] as const) {
  for (const theme of ['light','dark'] as const) {
    test('connectionless X share at 320px / '+mode+' / '+theme,async ({page},testInfo)=>{
      await page.setViewportSize({width:320,height:780});
      await page.emulateMedia({colorScheme:theme});
      await page.addInitScript(value=>localStorage.setItem('veinvite_theme',value),theme);
      const wallet='0x'+'1'.repeat(40);
      const token='12345678-1234-4123-8123-123456789012';
      const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp='+token;
      const postUrl='https://x.com/example/status/1234567890';
      const connectUrl='/api/rewards/x-promotion/x-connect/start?inviteCode=ml%3A'+token;
      const breakdown=[{category:'active',baseClaimWei:'27000000000000000000',xShareHeldWei:'3000000000000000000'}];
      let checked=false,holding=false,submissions=0,popups=0;
      // All non-local browser traffic is intercepted; the X composer is a fixture, not a real request.
      await page.context().route(url=>!['127.0.0.1','localhost'].includes(url.hostname),async route=>{
        const url=new URL(route.request().url());
        if(url.origin==='https://x.com'&&url.pathname==='/intent/post'){
          expect(url.searchParams.get('text')).toContain(link);
          popups++;
          await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Mock X composer</title>'});
          return;
        }
        await route.abort();
      });
      await page.route('**/api/rewards/multilevel/claims*',async route=>{
        if(route.request().method()==='POST'){
          expect(route.request().postDataJSON()).toEqual({component:'X',wallet,token,postUrl});
          submissions++;holding=true;
          await route.fulfill({json:{result:'HOLDING'}});
          return;
        }
        const offer={category:'round',token,amount:'3000000000000000000',deadline:'2030-01-01T00:00:00Z',
          ...(holding?{state:'HOLDING',checkAt:'2030-01-02T00:00:00Z'}:
            {state:'OFFERED',link,connectionless:{mode,checked,submitted:false}})};
        await route.fulfill({json:{rows:[],after:null,rounds:[{round:128,base:'27000000000000000000',
          state:'CONFIRMED',breakdown,offers:[offer],...(holding?{}:{connectUrl})}]}});
      });
      await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
      const card=page.getByRole('region',{name:'라운드 보상'});
      const share=card.getByRole('link',{name:/X에 공유하기/});
      const connect=card.getByRole('link',{name:'X 계정 연결 (선택)'});
      const address=card.getByLabel('글 주소',{exact:true});
      const noOverflow=async()=>{
        expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      };
      const capture=async(name:string)=>{
        await noOverflow();
        await testInfo.attach(name,{body:await card.screenshot(),contentType:'image/png'});
      };
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      await expect(share).toBeVisible();
      await expect(connect).toBeVisible();
      expect(await share.evaluate(el=>el.getBoundingClientRect().top)).toBeLessThan(await connect.evaluate(el=>el.getBoundingClientRect().top));
      const intent=new URL((await share.getAttribute('href'))!);
      expect(intent.origin+intent.pathname).toBe('https://x.com/intent/post');
      expect(intent.searchParams.get('text')).toContain(link);
      await expect(address).toHaveCount(0);
      if(mode==='paste') await expect(card).toContainText('공유 후 반드시 글 주소를 등록해 주세요.');
      await capture('before-share');

      const popupPromise=page.waitForEvent('popup');
      await share.click();
      const popup=await popupPromise;
      await expect(popup).toHaveTitle('Mock X composer');
      await popup.close();
      expect(popups).toBe(1);
      await expect(card.getByText('글을 확인하고 있어요.',{exact:true})).toBeVisible();
      await capture('checking');
      if(mode==='search'){
        await expect(address).toHaveCount(0);
        checked=true;
        await page.reload();
      }
      await expect(address).toBeVisible();
      await expect(card.getByRole('button',{name:'글 확인하기'})).toBeDisabled();
      await address.fill(postUrl);
      await capture('paste-link');
      await card.getByRole('button',{name:'글 확인하기'}).click();
      await expect(card).toContainText('게시물 확인 완료');
      await expect(address).toHaveCount(0);
      await expect(share).toHaveCount(0);
      expect(submissions).toBe(1);
      await noOverflow();
    });
  }
}


test('connectionless submission distinguishes invalid posts, retry and a closed registration window',async ({page})=>{
  await page.setViewportSize({width:320,height:780});
  await page.context().route(url=>!['127.0.0.1','localhost'].includes(url.hostname),route=>route.abort());
  const token='12345678-1234-4123-8123-123456789012';
  let result='INVALID_POST',submitted=false,rejected=false,closed=false;
  const invalid='내 글이 아니거나 공유 링크가 없는 글이에요.';
  const checking='글을 확인하고 있어요.';
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    if(route.request().method()==='POST'){
      submitted=result==='RETRY';rejected=result==='INVALID_POST';
      await route.fulfill({status:submitted?503:422,json:{result}});
      return;
    }
    await route.fulfill({json:{rows:[],after:null,rounds:[{round:128,base:'27000000000000000000',
      state:'CONFIRMED',breakdown:[{category:'active',baseClaimWei:'27000000000000000000',xShareHeldWei:'3000000000000000000'}],
      offers:[{category:'round',token,amount:'3000000000000000000',state:'OFFERED',
        deadline:new Date(Date.now()+(closed?-2:2)*3600000).toISOString(),
        link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp='+token,
        connectionless:{mode:'paste',checked:true,submitted,rejected}}]}]}});
  });
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  const address=card.getByLabel('글 주소',{exact:true});
  await address.fill('https://x.com/example/status/111');
  await card.getByRole('button',{name:'글 확인하기'}).click();
  await expect(card.getByRole('alert')).toHaveText(invalid);
  await expect(card.getByText(checking,{exact:true})).toHaveCount(0);
  await expect(address).toBeVisible();
  await page.reload();
  await expect(card.getByRole('alert')).toHaveText(invalid);
  result='RETRY';
  await address.fill('https://x.com/example/status/222');
  await card.getByRole('button',{name:'글 확인하기'}).click();
  await expect(card.getByText(checking,{exact:true})).toBeVisible();
  await expect(card.getByText(invalid,{exact:true})).toHaveCount(0);
  closed=true;
  await page.reload();
  await expect(card.getByText("공유 기한이 지났어요. 기한 안에 올린 게시물은 자동으로 확인해요.",{exact:true})).toBeVisible();
  await expect(address).toHaveCount(0);
  await expect(card.getByRole('link',{name:/X에 공유하기/})).toHaveCount(0);
  await expect(card.getByText('공유 후 반드시 글 주소를 등록해 주세요.',{exact:true})).toHaveCount(0);
});

test('unavailable outstanding amount retries quietly, keeps claims usable and preserves the last known amount',async ({page})=>{
  await page.setViewportSize({width:360,height:780});
  await page.clock.install();
  let reads=0;
  const row={round:132,state:'OPEN',base:'9000000000000000000',offers:[],
    closes:'2030-01-01T00:00:00Z',
    breakdown:[{category:'active',baseClaimWei:'9000000000000000000',xShareHeldWei:'0'}]};
  await page.route('**/api/rewards/multilevel/claims*',async route=>{
    const panel=new URL(route.request().url()).searchParams.get('panel');
    if(panel==='history') return route.fulfill({json:{rows:[],next:null}});
    reads++;
    // Unknown, known, unknown again, and a definite zero.
    const owedWei=reads===2?'3000000000000000000':reads>=4?'0':null;
    await route.fulfill({json:{after:null,rows:[],rounds:[row],owedWei}});
  });
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  const claim=card.getByRole('button',{name:'한 번에 수령'});
  const offset=page.locator('[data-reward-offset]');
  await expect(claim).toBeEnabled();
  await expect(offset).toHaveCount(0);
  expect(reads).toBe(1);
  await page.clock.fastForward(46_000);
  await expect(offset).toContainText('3');
  await expect(claim).toBeEnabled();
  expect(reads).toBe(2);
  await page.clock.fastForward(301_000);
  await expect.poll(()=>reads).toBe(3);
  await expect(offset).toContainText('3');
  await expect(claim).toBeEnabled();
  await page.clock.fastForward(46_000);
  expect(reads).toBe(3);
  await page.clock.fastForward(301_000);
  await expect(offset).toHaveCount(0);
  await expect(claim).toBeEnabled();
});
