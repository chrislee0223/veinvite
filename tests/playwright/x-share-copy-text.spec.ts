import { expect, test, type Page } from '@playwright/test';
import { verifyShareContent } from '../../src/lib/rewards/multilevelSharePolicy';

const token='12345678-1234-4123-8123-123456789012';
const link='https://veinvite.vercel.app/s/abcdefghijklmnop?xp='+token;
const base='27000000000000000000';
const deadline='2099-01-01T00:00:00Z';
const copy='공유 글 복사';
const copied='복사됨';

async function setup(page:Page, theme:'light'|'dark',blocked=false){
  await page.setViewportSize({width:320,height:780});
  await page.emulateMedia({colorScheme:theme});
  await page.context().route(url=>!['localhost','127.0.0.1'].includes(url.hostname),route=>route.abort());
  await page.addInitScript(({theme,blocked})=>{
    localStorage.setItem('veinvite_theme',theme);
    const save=(text:string)=>{
      if(blocked) throw new Error('Clipboard unavailable');
      document.documentElement.dataset.qaClipboard=text;
    };
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      write:async(items:ClipboardItem[])=>save(await (await items[0].getType('text/plain')).text()),
      writeText:async(text:string)=>save(text),
    }});
    window.open=(url?:string|URL)=>{
      document.documentElement.dataset.qaIntent=String(url);
      return null;
    };
  },{theme,blocked});
}

function intentText(url:string){
  const params=new URL(url).searchParams;
  const text=params.get('text')??'';
  const extra=params.get('url');
  return extra ? text+' '+extra : text;
}

async function noOverflow(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  for(const node of await page.locator('[data-copy-share-text], [data-copy-share-fallback]').all()){
    expect(await node.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1 && el.getBoundingClientRect().left>=-1)).toBe(true);
  }
}

function roundOffer(alternate:boolean,offerDeadline=deadline,offerLink:string|undefined=link){
  return {category:'round',token,amount:'3000000000000000000',deadline:offerDeadline,state:'OFFERED',
    link:offerLink,...(alternate?{connectionless:{mode:'paste',checked:false,submitted:false}}:{})};
}
function round(offer:Omit<ReturnType<typeof roundOffer>,'link'> & {link?:string}){
  return {round:135,base,state:'CONFIRMED',breakdown:[{category:'active',baseClaimWei:base,
    xShareHeldWei:'3000000000000000000'}],offers:[offer]};
}
async function routeRound(page:Page,row:ReturnType<typeof round>){
  await page.route('**/api/rewards/multilevel/claims*',route=>route.fulfill({json:{rows:[],after:null,rounds:[row]}}));
}
for(const theme of ['light','dark'] as const){
  for(const alternate of [true,false]){
    test('round share copies exact post at 320px / '+theme+' / '+(alternate?'unconnected':'connected'),async({page},testInfo)=>{
      await setup(page,theme);
      await routeRound(page,round(roundOffer(alternate)));
      await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
      const card=page.getByRole('region',{name:'라운드 보상'});
      const share=card.getByRole('link',{name:/X에 공유/});
      const button=card.getByRole('button',{name:copy,exact:true});
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      await expect(button).toBeVisible();
      const expected=intentText((await share.getAttribute('href'))!);
      expect(expected).toContain(link);
      expect(await button.evaluate(el=>el.parentElement?.previousElementSibling?.tagName)).toBe('A');
      await testInfo.attach('copy-button-'+theme,{body:await card.screenshot(),contentType:'image/png'});
      await button.click();
      await expect(page.locator('html')).toHaveAttribute('data-qa-clipboard',expected);
      expect(verifyShareContent({round:135,base,link},expected,[link])).toBe('VALID');
      await expect(card.getByRole('button',{name:copied,exact:true})).toBeVisible();
      await expect(card.getByRole('status').filter({hasText:copied})).toHaveText(copied);
      await expect(card.getByText('글을 확인하고 있어요.',{exact:true})).toBeVisible();
      if(alternate){
        await expect(card.getByLabel('글 주소',{exact:true})).toBeVisible();
      }else{
        await expect(card.getByLabel('글 주소',{exact:true})).toHaveCount(0);
      }
      await noOverflow(page);
      await expect(button).toBeVisible({timeout:5000});
    });
  }
  test('blocked clipboard shows selectable exact post, never copied / '+theme,async({page},testInfo)=>{
    await setup(page,theme,true);
    await routeRound(page,round(roundOffer(true)));
    await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
    const card=page.getByRole('region',{name:'라운드 보상'});
    const share=card.getByRole('link',{name:/X에 공유하기/});
    const expected=intentText((await share.getAttribute('href'))!);
    await card.getByRole('button',{name:copy,exact:true}).click();
    const fallback=card.locator('textarea[data-copy-share-fallback]');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveValue(expected);
    await expect(card.getByRole('button',{name:copied,exact:true})).toHaveCount(0);
    await expect(card.getByText(copied,{exact:true})).toHaveCount(0);
    expect(await fallback.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([0,expected.length]);
    await expect(card.getByText('글을 확인하고 있어요.',{exact:true})).toBeVisible();
    await noOverflow(page);
    await testInfo.attach('manual-copy-'+theme,{body:await card.screenshot(),contentType:'image/png'});
  });
}

test('round copy is absent without a link and after the deadline',async({page})=>{
  await setup(page,'light');
  await routeRound(page,round({...roundOffer(false),link:undefined}));
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  await expect(card).toBeVisible();
  await expect(card.getByRole('link',{name:/X에 공유/})).toHaveCount(0);
  await expect(card.locator('[data-copy-share-text]')).toHaveCount(0);
  await page.unroute('**/api/rewards/multilevel/claims*');
  await routeRound(page,round(roundOffer(true,'2000-01-01T00:00:00Z')));
  await page.reload();
  await expect(card).toBeVisible();
  await expect(card.locator('[data-copy-share-text]')).toHaveCount(0);
});

test('connected browser page copies the exact X intent including a separate URL',async({page})=>{
  await setup(page,'light');
  await page.goto('/qa/x-connect?state=connected&locale=ko&share=full');
  const share=page.getByRole('link',{name:'X에 공유',exact:true});
  const button=page.getByRole('button',{name:copy,exact:true});
  await expect(button).toBeVisible();
  const expected=intentText((await share.getAttribute('href'))!);
  expect(expected).toContain(link);
  await button.click();
  await expect(page.locator('html')).toHaveAttribute('data-qa-clipboard',expected);
  await expect(page.getByRole('button',{name:copied,exact:true})).toBeVisible();
  await noOverflow(page);
  for(const state of ['missing','expired']){
    await page.goto('/qa/x-connect?state=connected&locale=ko&share='+state);
    await expect(page.locator('main[data-x-connect=connected]')).toBeVisible();
    await expect(page.locator('[data-copy-share-text]')).toHaveCount(0);
  }
});

const promotion={inviteCode:'QA-X-PROMO-LAYOUT',state:'OPEN',amountWei:'1000000000000000000',amountB3tr:'1',
  openedAt:'2026-01-01T00:00:00Z',postDeadlineAt:deadline,submissionGraceSeconds:900,shareToken:token,
  submittedAt:null,verifyAfter:null,paidAt:null};
test('legacy receipt and extra reward copy the same full post that the share action opens',async({page})=>{
  await setup(page,'dark');
  let current:unknown=null;
  await page.route('**/api/rewards/x-promotion?*',route=>route.fulfill({json:{promotion:current,
    xConnectAvailable:true,xUrlLessEnabled:true,xConnected:true,promotionPending:false}}));
  for(const offered of [null,promotion]){
    current=offered;
    await page.goto('/qa/x-promotion-layout?locale=ko');
    const share=page.locator(offered?'.promotionShare':'.genericShare');
    await expect(share).toBeVisible();
    await share.click();
    const actual=await page.locator('html').getAttribute('data-qa-intent');
    expect(actual).toBeTruthy();
    const expected=intentText(actual!);
    await page.getByRole('button',{name:copy,exact:true}).click();
    await expect(page.locator('html')).toHaveAttribute('data-qa-clipboard',expected);
    await expect(page.getByRole('button',{name:copied,exact:true})).toBeVisible();
    await noOverflow(page);
  }
  for(const offered of [{...promotion,shareToken:null},{...promotion,postDeadlineAt:'2000-01-01T00:00:00Z'}]){
    current=offered;
    await page.goto('/qa/x-promotion-layout?locale=ko');
    await expect(page.locator('.promotionPanel')).toBeVisible();
    await expect(page.locator('[data-copy-share-text]')).toHaveCount(0);
  }
});

test('connected share remembers checking through reload and replaces it with the actual holding status',async({page})=>{
  await setup(page,'light');
  await page.context().route(url=>url.origin==='https://x.com'&&url.pathname==='/intent/post',
    route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Mock X composer</title>'}));
  let current=round(roundOffer(false));
  await page.route('**/api/rewards/multilevel/claims*',route=>route.fulfill({json:{rows:[],after:null,rounds:[current]}}));
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  const checking=card.getByText('글을 확인하고 있어요.',{exact:true});
  await expect(checking).toHaveCount(0);
  const popupPromise=page.waitForEvent('popup');
  await card.getByRole('link',{name:/X에 공유/}).click();
  const popup=await popupPromise;
  await expect(popup).toHaveTitle('Mock X composer');
  await popup.close();
  await expect(checking).toBeVisible();
  await expect(card.getByLabel('글 주소',{exact:true})).toHaveCount(0);
  await page.reload();
  await expect(checking).toBeVisible();
  const holding={...roundOffer(false),state:'HOLDING',checkAt:deadline};
  current=round(holding);
  await page.reload();
  await expect(card.getByText(/게시물 확인 완료/)).toBeVisible();
  await expect(checking).toHaveCount(0);
  await expect(card.locator('[data-copy-share-text]')).toHaveCount(0);
  await noOverflow(page);
});

test('connected blocked clipboard still offers manual copy and checking, not copied',async({page})=>{
  await setup(page,'dark',true);
  await routeRound(page,round(roundOffer(false)));
  await page.goto('/qa/render?scenario=multilevel-claims&locale=ko');
  const card=page.getByRole('region',{name:'라운드 보상'});
  await card.getByRole('button',{name:copy,exact:true}).click();
  await expect(card.locator('textarea[data-copy-share-fallback]')).toBeVisible();
  await expect(card.getByRole('button',{name:copied,exact:true})).toHaveCount(0);
  await expect(card.getByText('글을 확인하고 있어요.',{exact:true})).toBeVisible();
  await page.reload();
  await expect(card.getByText('글을 확인하고 있어요.',{exact:true})).toBeVisible();
  await expect(card.getByLabel('글 주소',{exact:true})).toHaveCount(0);
  await noOverflow(page);
});
