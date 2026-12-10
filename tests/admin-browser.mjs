import {mkdir,readFile} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

let browser;
try{ browser=await chromium.launch({channel:'chrome',headless:true}); }
catch(error){ console.log(`ADMIN BROWSER SKIPPED: Chrome unavailable (${error.message.split('\n')[0]})`); process.exit(0); }
const dist=path.resolve('dist');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
const server=http.createServer(async(request,response)=>{
  try{
    const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    const target=path.resolve(dist,`.${pathname}`);
    if(!target.startsWith(`${dist}${path.sep}`))throw Error('invalid path');
    const content=await readFile(target);
    response.writeHead(200,{'content-type':mime[path.extname(target)]||'application/octet-stream'}).end(content);
  }catch{response.writeHead(404).end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const adminUrl=`http://127.0.0.1:${server.address().port}/admin.html`;
await mkdir('artifacts',{recursive:true});

const summary={
  generatedAt:'2026-09-21T14:10:00.000Z',
  metrics:{visits:128,sessions:54,queries:96,details:31,interactions:42},
  daily:['15','16','17','18','19','20','21'].map((day,index)=>({date:`2026-09-${day}`,visits:12+index,queries:8+index,interactions:3+index})),
  popular:{
    campuses:[{label:'河西',count:48}],
    buildings:[{label:'主楼',count:32}],
    periods:[{label:'第 1 节',count:40}],
    rooms:[{label:'A101',count:12}],
    layouts:[{label:'找空教室 · 日程表',count:18},{label:'找空教室 · 卡片',count:14}],
    actions:[{label:'切换日程表视图',count:16},{label:'查看作息时间',count:9},{label:'周表跳看当日',count:5}],
    filters:[{label:'搜索：A101',count:11},{label:'容量：≥ 60 人',count:7}]
  },
  recent:[
    {
      id:'query-1',timestamp:'2026-09-21T13:40:00.000Z',type:'query',sessionId:'session-query',path:'/',
      data:{date:'2026-09-18',campus:'河西',building:'主楼',floor:'2F',minCapacity:60,type:'多媒体',periods:[1,2],search:'A101',resultCount:12,resultKind:'rooms',view:'time',layout:'matrix',trigger:'search'}
    },
    {
      id:'view-1',timestamp:'2026-09-21T13:39:00.000Z',type:'results_view',sessionId:'session-query',path:'/',
      data:{layout:'matrix',from:'cards',view:'time',building:'主楼',resultCount:24}
    },
    {
      id:'bell-1',timestamp:'2026-09-21T13:38:00.000Z',type:'bell_dialog',sessionId:'session-query',path:'/',
      data:{action:'open',view:'time'}
    },
    {
      id:'act-1',timestamp:'2026-09-21T13:37:00.000Z',type:'ui_action',sessionId:'session-query',path:'/',
      data:{action:'week_date_jump',detail:'2026-09-19',target:'A101',view:'time',layout:'matrix'}
    },
    {
      id:'err-1',timestamp:'2026-09-21T13:36:00.000Z',type:'client_error',sessionId:'session-query',path:'/',
      data:{stage:'week_fallback',message:'timeout',date:'2026-09-18',fallbackOk:true}
    }
  ]
};

async function verify(viewport,name){
  const context=await browser.newContext({viewport,locale:'zh-CN',colorScheme:'light'});
  const page=await context.newPage();
  await page.route('**/api/admin/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({authenticated:true,method:'passkey',expiresAt:'2026-10-06T00:00:00.000Z',subject:'user-1'})}));
  await page.route('**/api/admin/collection/status',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({active:false,status:'idle',persisted:{lastResult:'complete',lastSuccessAt:'2026-09-21T14:07:04.864Z'}})}));
  await page.route('**/api/analytics/summary?**',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(summary)}));
  await page.goto(adminUrl,{waitUntil:'networkidle'});
  await page.locator('#dashboard:not([hidden])').waitFor();
  assert.equal(await page.locator('#collection-status').textContent(),'已完成');
  assert.equal(await page.locator('#collection-trigger').isVisible(),true);
  assert.equal(await page.locator('#interaction-total').textContent(),'42 次交互');
  assert.match(await page.locator('#popular-layouts').textContent(),/找空教室 · 日程表/);
  assert.match(await page.locator('#popular-actions').textContent(),/切换日程表视图/);
  assert.match(await page.locator('#popular-filters').textContent(),/搜索：A101/);
  assert.match(await page.locator('#recent-events .event-detail').first().textContent(),/查询日期 2026-09-18/);
  assert.match(await page.locator('#recent-events .event-detail').first().textContent(),/搜索 “A101”/);
  assert.match(await page.locator('#recent-events').textContent(),/切换视图/);
  assert.match(await page.locator('#recent-events').textContent(),/查看作息表/);
  assert.match(await page.locator('#recent-events').textContent(),/周表跳转/);
  assert.match(await page.locator('#recent-events').textContent(),/回退成功/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:`artifacts/${name}`,fullPage:true});
  await context.close();
}

async function verifySignedOut(){
  const context=await browser.newContext({viewport:{width:390,height:1000},locale:'zh-CN',colorScheme:'light'});
  const page=await context.newPage();
  await page.route('**/api/admin/session',route=>route.fulfill({status:401,contentType:'application/json',body:'{"authenticated":false}'}));
  await page.goto(`${adminUrl}?auth=forbidden`,{waitUntil:'networkidle'});
  await page.locator('#passkey-login').waitFor();
  assert.equal(await page.locator('#passkey-login').isVisible(),true);
  assert.equal(await page.locator('#passkey-login').getAttribute('href'),'/api/admin/auth/login');
  assert.equal(await page.locator('#dashboard').isVisible(),false);
  assert.equal(await page.locator('#auth-error').textContent(),'当前账号没有管理权限');
  assert.equal(new URL(page.url()).search,'');
  await context.close();
}

try{
  await verify({width:1440,height:1000},'admin-desktop.png');
  await verify({width:390,height:1000},'admin-mobile.png');
  await verifySignedOut();
  console.log('ADMIN BROWSER VERIFIED desktop, mobile, and signed-out passkey login');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
