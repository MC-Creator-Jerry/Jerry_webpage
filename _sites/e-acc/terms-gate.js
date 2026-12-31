/* 协议更新后强制重新确认 · EAcc20261226100857ReacceptTerms */
(function(){
  var VERSION="EAcc20261226100857ReacceptTerms", KEY="termsAck:EAcc", TERMS_URL="/terms.html", BODY="<h3>用户协议已更新，请重新阅读并确认</h3><ul class=\"tg-list\"><li><strong>服务性质</strong>本站是 e-acc 授权网络工具箱的介绍与下载页，提供安装包、zip 压缩包及备用镜像下载，并链接开源仓库。工具本体在你的电脑本地运行，只做只读链路诊断与配置生成：测延迟、优选 DNS、TCP 端口与 MTU 探测、扫描本机已安装软件的联网域名并生成 preconnect 与缓存头配置片段。本站不做流量代理，不修改 hosts，不绕过学校或单位的网络访问限制，也没有账号体系、会员等级或用户内容发布功能。</li><li><strong>软件使用与授权</strong>内网连接功能使用官方 WireGuard，必须在配置里标记授权才允许连接，操作会写入审计日志。请仅在你有权管理或已获明确授权的网络环境中使用连接功能，并遵守所在网络管理制度与相关法律法规；因越权使用产生的后果由使用者自行承担。自动更新会检查 GitHub Releases，只替换程序文件，保留 config 与日志，并自动重建桌面快捷方式；升级时保留 config/settings.json。</li><li><strong>下载与环境风险</strong>安装包与压缩包来自 GitHub Releases 与本站备用镜像，请核对来源后运行。软件与页面均按现状提供，可能因操作系统环境、权限、网络状况或第三方服务变化而出现异常；本站不保证对所有设备与网络环境的兼容性，也不提供远程代配置服务。</li><li><strong>隐私、服务边界与规则变更</strong>诊断在本机执行，不上传任何诊断数据；配置、审计日志与设置文件留存在你的电脑上。本站不收集或存储个人信息，也不投放广告。用户协议如有更新，会在协议页（https://e-acc.pages.dev/terms.html）公布新的版本号与更新日期，更新后继续使用即视为接受新版本。</li></ul><p class=\"tg-sub\">若不同意，请勿继续使用本站。</p>", DATE="2026-12-26";
  var NEEDS_LOGIN=false, ME_URL="", ME_MODE="", ACK_URL="";
  var LOGOUT_URL="", LOGOUT_METHOD="POST", LOCAL_KEYS=[];
  var m=null, shown=false, loggedIn=false;

  function localAccepted(){ try{ return localStorage.getItem(KEY)===VERSION; }catch(e){ return false; } }
  function setLocal(){ try{ localStorage.setItem(KEY, VERSION); }catch(e){} }
  function exempt(){
    var p=(location.pathname||'/').replace(/[\/]+$/,'/');
    return /\/(terms|terms\.html|new|setup|sso|qr-login|contact-login|password_reset)\/?(index\.html)?$/.test(p) || p.indexOf('/terms/')===0 || location.pathname.indexOf('_CORE_BACKUP')>=0;
  }
  function hide(){
    shown=false;
    if(m&&m.parentNode){ m.remove(); document.body.style.overflow=''; }
  }
  function accept(){
    setLocal();
    if(loggedIn&&ACK_URL){
      try{ fetch(ACK_URL,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:VERSION})}).catch(function(){}); }catch(e){}
    }
    hide();
  }
  function doLogout(){
    hide();
    try{ fetch(LOGOUT_URL,{method:LOGOUT_METHOD,credentials:'include',cache:'no-store'}).catch(function(){}); }catch(e){}
    for(var i=0;i<LOCAL_KEYS.length;i++){ try{ localStorage.removeItem(LOCAL_KEYS[i]); }catch(e){} }
    setTimeout(function(){ location.reload(); }, 260);
  }
  function isLoggedIn(d){
    if(ME_MODE==='xly') return !!(d&&d.login);
    if(ME_MODE==='teahouse') return !!(d&&(d.loggedIn||d.login));
    if(ME_MODE==='bookstation') return !!(d&&(d.loggedIn||d.user||d.isAdmin));
    if(ME_MODE==='cross') return !!(d&&((d.user&&d.user.login)||d.login));
    return !!(d&&d.ok&&d.user);
  }
  function build(){
    if(m) return m;
    m=document.createElement('div');
    m.className='tg-mask'; m.setAttribute('role','dialog'); m.setAttribute('aria-modal','true');
    m.innerHTML='<div class="tg-card"><div class="tg-scroll"><h2>用户协议更新确认</h2>'+
      '<p class="tg-sub">协议版本 <b>'+VERSION+'</b> · 更新日期 '+DATE+'</p>'+
      BODY+
      '</div><div class="tg-acts">'+
        '<button type="button" class="tg-btn tg-accept" id="tgAccept">我已阅读并同意</button>'+
        '<button type="button" class="tg-btn tg-decline" id="tgDecline">'+(NEEDS_LOGIN?'不同意并退出登录':'不同意，离开本站')+'</button>'+
        '<a class="tg-link" href="'+TERMS_URL+'" target="_blank" rel="noopener">查看完整条款页</a>'+
      '</div></div>';
    m.addEventListener('click',function(e){
      if(e.target&&e.target.id==='tgAccept'){ accept(); }
      else if(e.target&&e.target.id==='tgDecline'){
        if(NEEDS_LOGIN) doLogout();
        else location.replace('about:blank');
      }
    });
    return m;
  }
  function show(){
    if(shown||exempt()) return;
    shown=true;
    function mount(){
      if(!shown||!document.body) return;
      var el=build();
      if(!el.parentNode) document.body.appendChild(el);
      document.body.style.overflow='hidden';
    }
    if(document.body) mount(); else document.addEventListener('DOMContentLoaded',mount);
  }
  function check(){
    if(exempt()) return Promise.resolve(null);
    if(!NEEDS_LOGIN){
      if(localAccepted()){ hide(); return Promise.resolve(null); }
      show(); return Promise.resolve(null);
    }
    try{
      return fetch(ME_URL,{credentials:'include',cache:'no-store'})
        .then(function(r){ return r.ok ? r.json() : null; })
        .then(function(d){
          loggedIn=isLoggedIn(d);
          if(!loggedIn){ hide(); return d; }
          if((ACK_URL&&d&&d.accepted)||localAccepted()){ setLocal(); hide(); return d; }
          show(); return d;
        })
        .catch(function(){ hide(); return null; });
    }catch(e){ hide(); return Promise.resolve(null); }
  }
  window.termsGateAccept=accept;
  window.termsGateVersion=VERSION;
  window.termsGateCheck=check;
  window.termsGateOnLogin=check;
  check();
  /* 站内 AJAX 登录（不整页刷新）时复核登录态 */
  if(NEEDS_LOGIN&&LOCAL_KEYS.length){
    var snap={};
    for(var i=0;i<LOCAL_KEYS.length;i++){ try{ snap[LOCAL_KEYS[i]]=localStorage.getItem(LOCAL_KEYS[i]); }catch(e){} }
    setInterval(function(){
      var changed=false;
      for(var i=0;i<LOCAL_KEYS.length;i++){
        try{
          var v=localStorage.getItem(LOCAL_KEYS[i]);
          if(v!==snap[LOCAL_KEYS[i]]){ snap[LOCAL_KEYS[i]]=v; changed=true; }
        }catch(e){}
      }
      if(changed) check();
    },800);
  }
})();
