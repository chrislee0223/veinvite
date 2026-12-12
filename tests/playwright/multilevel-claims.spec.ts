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
