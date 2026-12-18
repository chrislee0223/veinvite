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
  test('one base request and separate X posts / '+locale,async ({page})=>{
    const ko=locale==='ko';
    const wallet='0x'+'1'.repeat(40);
    await page.setViewportSize({width:360,height:780});
    const breakdown=['onboarding','active','leader'].map((category,i)=>({
      category,baseClaimWei:String(BigInt(9*(i+1))*10n**18n),
    }));
    const offers=breakdown.map((item,i)=>({category:item.category,token:'token'+i,
      link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=token'+i,
      amount:String(BigInt(i+1)*10n**18n),deadline:'2030-01-01T00:00:00Z',state:'OFFERED'}));
    let state='OPEN';
    let requests=0;
    await page.route('**/api/rewards/multilevel/claims*',async route=>{
      if(route.request().method()==='POST'){
        expect(route.request().postDataJSON()).toEqual({wallet,component:'BASE',round:128});
        state='RESERVED'; requests++;
        await route.fulfill({json:{result:'RESERVED'}});return;
      }
      await route.fulfill({json:{after:null,rows:[],rounds:[{round:128,base:'54000000000000000000',
        state,breakdown,offers:state==='CONFIRMED'?offers:[]}]}});
    });
    await page.goto('/qa/render?scenario=multilevel-claims&locale='+locale);
    const card=page.getByRole('region',{name:ko?'라운드 보상':'Round rewards'});
    await expect(card).toContainText('54.00 B3TR');
    await card.getByRole('button',{name:ko?'한 번에 수령':'Claim all'}).click();
    await expect(card).toContainText(ko?'수령 신청 접수':'Claim requested');
    await expect(card.locator('form')).toHaveCount(0);
    state='CONFIRMED';
    await card.getByRole('button',{name:ko?'보상 새로고침':'Refresh rewards'}).click();
    await expect(card.locator('form')).toHaveCount(3);
    for(let i=0;i<3;i++){
      const form=card.locator('form').nth(i);
      await form.locator('summary').click();
      await expect(form).toContainText('Round 128');
      await expect(form).toContainText(offers[i].link);
      await expect(form).toContainText(String(9*(i+1))+'.00 #B3TR');
    }
    expect(requests).toBe(1);
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  });
}
