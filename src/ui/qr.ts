/**
 * 极简、零依赖的 QR Code (Byte mode, Level L) SVG 生成器。
 * 作为字符串片段拼入 /app.js（严格 CSP 下无内联脚本）。
 */
export const QR_JS = `
var QR = (function(){
  var EXP = new Array(256), LOG = new Array(256);
  for(var i=0,x=1;i<255;i++){ EXP[i]=x; LOG[x]=i; x<<=1; if(x&256) x^=285; }
  EXP[255]=EXP[0];
  function gfMul(a,b){ return (a===0||b===0)?0:EXP[(LOG[a]+LOG[b])%255]; }
  function polyMul(p,q){
    var r=new Array(p.length+q.length-1).fill(0);
    for(var i=0;i<p.length;i++) for(var j=0;j<q.length;j++) r[i+j]^=gfMul(p[i],q[j]);
    return r;
  }
  function rsGen(deg){
    var g=[1];
    for(var i=0;i<deg;i++) g=polyMul(g,[1,EXP[i]]);
    return g;
  }
  function rsEncode(data, ecLen){
    var g=rsGen(ecLen), buf=data.concat(new Array(ecLen).fill(0));
    for(var i=0;i<data.length;i++){
      var f=buf[i];
      if(f!==0) for(var j=0;j<g.length;j++) buf[i+j]^=gfMul(g[j],f);
    }
    return buf.slice(data.length);
  }
  // Version 1..10 (Level L): [totalDataBytes, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignPos[]]
  var VERS = [
    null,
    [19, 7, 1, 19, 0, 0, []],
    [34, 10, 1, 34, 0, 0, [6,18]],
    [55, 15, 1, 55, 0, 0, [6,22]],
    [80, 20, 1, 80, 0, 0, [6,26]],
    [108, 26, 1, 108, 0, 0, [6,30]],
    [136, 18, 2, 68, 0, 0, [6,34]],
    [156, 20, 2, 78, 0, 0, [6,22,38]],
    [194, 24, 2, 97, 0, 0, [6,24,42]],
    [232, 30, 2, 116, 0, 0, [6,26,46]],
    [274, 18, 2, 68, 2, 69, [6,28,50]]
  ];
  function encodeBytes(str){
    var bytes = typeof TextEncoder !== 'undefined' ? Array.from(new TextEncoder().encode(str)) : [];
    if(!bytes.length && str.length){
      for(var i=0;i<str.length;i++) bytes.push(str.charCodeAt(i)&255);
    }
    var ver = 0;
    for(var v=1;v<VERS.length;v++){
      var cap = VERS[v][0] - (v<=9 ? 2 : 3);
      if(bytes.length <= cap){ ver = v; break; }
    }
    if(!ver) throw new Error('链接过长，无法生成二维码');
    var info = VERS[ver];
    var bits = [];
    function pushBits(val, len){ for(var b=len-1;b>=0;b--) bits.push((val>>b)&1); }
    pushBits(4, 4); // Byte mode
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for(var i=0;i<bytes.length;i++) pushBits(bytes[i], 8);
    var totalBits = info[0]*8;
    for(var i=0;i<4 && bits.length<totalBits;i++) bits.push(0);
    while(bits.length%8!==0) bits.push(0);
    var pad=[0xec,0x11], pi=0;
    while(bits.length<totalBits){ pushBits(pad[pi++%2], 8); }
    var data=[];
    for(var i=0;i<bits.length;i+=8){
      var b=0; for(var j=0;j<8;j++) b=(b<<1)|bits[i+j];
      data.push(b);
    }
    var ecLen=info[1], b1=info[2], d1=info[3], b2=info[4], d2=info[5];
    var dBlocks=[], eBlocks=[], pos=0;
    for(var i=0;i<b1;i++){ var blk=data.slice(pos,pos+d1); pos+=d1; dBlocks.push(blk); eBlocks.push(rsEncode(blk,ecLen)); }
    for(var i=0;i<b2;i++){ var blk=data.slice(pos,pos+d2); pos+=d2; dBlocks.push(blk); eBlocks.push(rsEncode(blk,ecLen)); }
    var codewords=[];
    var maxD=Math.max(d1,d2);
    for(var i=0;i<maxD;i++) for(var b=0;b<dBlocks.length;b++) if(i<dBlocks[b].length) codewords.push(dBlocks[b][i]);
    for(var i=0;i<ecLen;i++) for(var b=0;b<eBlocks.length;b++) codewords.push(eBlocks[b][i]);

    var size = ver*4+17;
    var mat = [], fn = [];
    for(var r=0;r<size;r++){ mat.push(new Array(size).fill(0)); fn.push(new Array(size).fill(false)); }
    function setFn(r,c,v){ mat[r][c]=v?1:0; fn[r][c]=true; }
    function finder(r0,c0){
      for(var dr=-1;dr<=7;dr++) for(var dc=-1;dc<=7;dc++){
        var r=r0+dr,c=c0+dc;
        if(r<0||r>=size||c<0||c>=size) continue;
        var on=(dr>=0&&dr<=6&&(dc===0||dc===6))||(dc>=0&&dc<=6&&(dr===0||dr===6))||(dr>=2&&dr<=4&&dc>=2&&dc<=4);
        setFn(r,c,on);
      }
    }
    finder(0,0); finder(0,size-7); finder(size-7,0);
    var ap = info[6];
    for(var i=0;i<ap.length;i++) for(var j=0;j<ap.length;j++){
      var ar=ap[i], ac=ap[j];
      if(fn[ar][ac]) continue;
      for(var dr=-2;dr<=2;dr++) for(var dc=-2;dc<=2;dc++){
        setFn(ar+dr,ac+dc,Math.max(Math.abs(dr),Math.abs(dc))!==1);
      }
    }
    for(var i=8;i<size-8;i++){ setFn(6,i,i%2===0); setFn(i,6,i%2===0); }
    setFn(size-8,8,1);
    for(var i=0;i<9;i++){ if(i!==6){ fn[8][i]=true; fn[i][8]=true; } }
    for(var i=0;i<8;i++){ fn[8][size-1-i]=true; fn[size-1-i][8]=true; }
    if(ver>=7){
      var vrem = ver<<12;
      for(var b=17;b>=12;b--) if((vrem>>b)&1) vrem^=(0x1f25<<(b-12));
      var vval=(ver<<12)|vrem;
      for(var i=0;i<18;i++){
        var bit=(vval>>i)&1;
        setFn(Math.floor(i/3), size-11+(i%3), bit);
        setFn(size-11+(i%3), Math.floor(i/3), bit);
      }
    }
    var cwBits=[];
    for(var i=0;i<codewords.length;i++) for(var b=7;b>=0;b--) cwBits.push((codewords[i]>>b)&1);
    var bi=0, up=true;
    for(var c=size-1;c>=1;c-=2){
      if(c===6) c=5;
      for(var k=0;k<size;k++){
        var r=up?(size-1-k):k;
        for(var d=0;d<2;d++){
          var cc=c-d;
          if(!fn[r][cc]){
            mat[r][cc] = bi<cwBits.length ? cwBits[bi++] : 0;
          }
        }
      }
      up=!up;
    }
    // 固定使用 mask 0 ((r+c)%2===0) 与 Level L 格式信息 (ec=01, mask=000 -> 01000 -> BCH+mask = 0x77c4)
    var bestMask=0, bestPen=1e9, bestMat=null;
    for(var mask=0;mask<8;mask++){
      var m=mat.map(function(row){ return row.slice(); });
      for(var r=0;r<size;r++) for(var c=0;c<size;c++){
        if(fn[r][c]) continue;
        var flip=false;
        if(mask===0) flip=(r+c)%2===0;
        else if(mask===1) flip=r%2===0;
        else if(mask===2) flip=c%3===0;
        else if(mask===3) flip=(r+c)%3===0;
        else if(mask===4) flip=(Math.floor(r/2)+Math.floor(c/3))%2===0;
        else if(mask===5) flip=((r*c)%2+(r*c)%3)===0;
        else if(mask===6) flip=(((r*c)%2+(r*c)%3)%2)===0;
        else flip=(((r+c)%2+(r*c)%3)%2)===0;
        if(flip) m[r][c]^=1;
      }
      var fdata=(1<<3)|mask, rem=fdata<<10;
      for(var b=14;b>=10;b--) if((rem>>b)&1) rem^=(0x537<<(b-10));
      var fbits=((fdata<<10)|rem)^0x5412;
      for(var i=0;i<=5;i++){ m[8][i]=(fbits>>(14-i))&1; m[size-1-i][8]=(fbits>>i)&1; }
      m[8][7]=(fbits>>8)&1; m[8][8]=(fbits>>7)&1; m[7][8]=(fbits>>6)&1;
      for(var i=0;i<8;i++) m[8][size-8+i]=(fbits>>(7-i))&1;
      for(var i=0;i<7;i++) m[size-7+i][8]=(fbits>>(6-i))&1;
      m[size-8][8]=1;
      var pen=0;
      for(var r=0;r<size;r++){
        var run=1;
        for(var c=1;c<size;c++){
          if(m[r][c]===m[r][c-1]) run++; else{ if(run>=5) pen+=3+(run-5); run=1; }
        }
        if(run>=5) pen+=3+(run-5);
      }
      for(var c=0;c<size;c++){
        var run=1;
        for(var r=1;r<size;r++){
          if(m[r][c]===m[r-1][c]) run++; else{ if(run>=5) pen+=3+(run-5); run=1; }
        }
        if(run>=5) pen+=3+(run-5);
      }
      if(pen<bestPen){ bestPen=pen; bestMask=mask; bestMat=m; }
    }
    return bestMat;
  }
  function toSvg(text, px){
    var m = encodeBytes(text), n = m.length, q = 4, tot = n + q*2;
    var path = '';
    for(var r=0;r<n;r++){
      for(var c=0;c<n;c++){
        if(m[r][c]) path += 'M'+(c+q)+','+(r+q)+'h1v1h-1z';
      }
    }
    var sz = px || 220;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+tot+' '+tot+'" width="'+sz+'" height="'+sz+'" shape-rendering="crispEdges"><rect width="'+tot+'" height="'+tot+'" fill="#fff"/><path d="'+path+'" fill="#111"/></svg>';
  }
  return { encodeBytes: encodeBytes, toSvg: toSvg };
})();
`;
