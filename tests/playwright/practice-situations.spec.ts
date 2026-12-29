import {expect,test,type Page} from '@playwright/test';

// The practice pages must never reach the application server: its answers are played inside the page.
async function open(page:Page,situation:string) {
  const sent:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.port&&/^\/api\/(rewards|notifications|invites|network|referral-links)/.test(url.pathname)) sent.push(url.pathname);
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/qa/view');
  await page.getByLabel('상황 고르기').selectOption(situation);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  return {sent,app:page.frameLocator('iframe[src^="/qa/"]')};
}

test('a claim goes from open to paid inside the picker',async({page})=>{
  const {sent,app}=await open(page,'do:claim');
  await app.locator('.notificationHistoryBell').click();
  await app.getByRole('button',{name:'보상 받으러 가기'}).click();
  await app.getByRole('button',{name:'한 번에 수령'}).click();
  await expect(app.locator('#round-rewards')).toContainText('지급 처리 중');
  await expect(app.locator('#round-rewards')).toContainText('지갑에 도착했어요',{timeout:20_000});
  expect(sent).toEqual([]);
});

test('sharing stays inside the practice page',async({page,context})=>{
  const {sent,app}=await open(page,'do:connect');
  await app.getByRole('link',{name:'X 계정 연결'}).click();
  await app.getByRole('link',{name:/X에 공유/}).first().click();
  await expect(app.locator('#round-rewards')).toContainText('게시물 확인 완료');
  await expect(page.getByRole('status').first()).toContainText('X에 글을 올린 것으로');
  expect(context.pages()).toHaveLength(1);
  expect(sent).toEqual([]);
});

test('errors recover after another press',async({page})=>{
  const {app}=await open(page,'do:claim-error');
  await app.getByRole('button',{name:'한 번에 수령'}).click();
  await app.getByRole('button',{name:'다시 불러오기'}).click();
  await app.getByRole('button',{name:'한 번에 수령'}).click();
  await expect(app.locator('#round-rewards')).toContainText('지급 처리 중');
  await page.getByLabel('상황 고르기').selectOption('do:load-error');
  await app.getByRole('button',{name:'다시 불러오기'}).click();
  await expect(app.getByRole('button',{name:'한 번에 수령'})).toBeVisible();
  // Without a press, a first read that failed is tried again by itself.
  await page.getByLabel('상황 고르기').selectOption('do:none');
  await page.getByLabel('상황 고르기').selectOption('do:load-error');
  await expect(app.getByRole('button',{name:'다시 불러오기'})).toBeVisible();
  await expect(app.getByRole('button',{name:'한 번에 수령'})).toBeVisible();
});
