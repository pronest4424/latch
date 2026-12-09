// Regenerates the generated parts of src/verifiers/MLDSA44Verifier.sol: the two unrolled Keccak-f[1600] round
// functions (kround12 / kround21), the 24 round constants and the packed zeta table (zeta^brv8(m) mod q).
// Offsets and constants are computed from their definitions (FIPS 202 / FIPS 204), not copied.
// Usage: node contracts/tools/gen-mldsa-tables.mjs <outdir>  -> round.yul, rc.txt, zetas.yul
import fs from 'node:fs';
// generates Yul keccak round functions, RC table and zeta table
const M = '0xffffffffffffffff';
// rotation offsets
const R = Array.from({length:5},()=>Array(5).fill(0));
let x=1,y=0;
for(let t=0;t<24;t++){ R[x][y]=((t+1)*(t+2)/2)%64; [x,y]=[y,(2*x+3*y)%5]; }
// RC via LFSR
function rc(t){ if(t%255===0) return 1n; let R=1n; for(let i=1;i<=t%255;i++){ R<<=1n; if(R&0x100n) R^=0x171n; } return R&1n; }
const RC=[]; for(let i=0;i<24;i++){ let c=0n; for(let j=0;j<=6;j++){ if(rc(j+7*i)) c|=1n<<BigInt((1<<j)-1);} RC.push(c); }
function lane(base,x,y){ return '0x'+(base+32*(x+5*y)).toString(16); }
function round(name,S,D){
  let o=[];
  o.push(`            function ${name}(rc) {`);
  o.push(`                let d0, d1, d2, d3, d4`);
  o.push(`                {`);
  for(let x=0;x<5;x++) o.push(`                    let c${x} := and(xor(xor(xor(xor(mload(${lane(S,x,0)}), mload(${lane(S,x,1)})), mload(${lane(S,x,2)})), mload(${lane(S,x,3)})), mload(${lane(S,x,4)})), ${M})`);
  for(let x=0;x<5;x++) o.push(`                    d${x} := xor(c${(x+4)%5}, or(shl(1, c${(x+1)%5}), shr(63, c${(x+1)%5})))`);
  o.push(`                }`);
  for(let yp=0;yp<5;yp++){
    o.push(`                {`);
    for(let xp=0;xp<5;xp++){
      const sx=(xp+3*yp)%5, sy=xp; const r=R[sx][sy];
      if(r===0) o.push(`                    let b${xp} := xor(mload(${lane(S,sx,sy)}), d${sx})`);
      else o.push(`                    let b${xp} := and(xor(mload(${lane(S,sx,sy)}), d${sx}), ${M})\n                    b${xp} := or(shl(${r}, b${xp}), shr(${64-r}, b${xp}))`);
    }
    for(let xp=0;xp<5;xp++){
      let e=`xor(b${xp}, and(not(b${(xp+1)%5}), b${(xp+2)%5}))`;
      if(xp===0&&yp===0) e=`xor(${e}, rc)`;
      o.push(`                    mstore(${lane(D,xp,yp)}, ${e})`);
    }
    o.push(`                }`);
  }
  o.push(`            }`);
  return o.join('\n');
}
let out=[];
out.push(round('kround12',0x400,0x800));
out.push(round('kround21',0x800,0x400));
// zetas
const Q=8380417n; function pw(b,e){let r=1n;b%=Q;while(e){if(e&1n)r=r*b%Q;b=b*b%Q;e>>=1n;}return r;}
function brv(m){let r=0;for(let i=0;i<8;i++) if(m&(1<<i)) r|=1<<(7-i); return r;}
const Z=[]; for(let m=0;m<256;m++) Z.push(pw(1753n,BigInt(brv(m))));
let zl=[]; for(let w=0;w<32;w++){ let h=''; for(let k=0;k<8;k++) h+=Z[w*8+k].toString(16).padStart(8,'0'); zl.push(`mstore(add(ZETAS, ${w*32}), 0x${h})`); }

const dir = process.argv[2] ?? '.';
fs.writeFileSync(dir + '/round.yul', out.slice(0,2).join('\n'));
fs.writeFileSync(dir + '/rc.txt', RC.map(c=>'0x'+c.toString(16).padStart(16,'0')).join('\n'));
fs.writeFileSync(dir + '/zetas.yul', zl.join('\n'));
console.log(R.map(r=>r.join(',')).join(' | '));
console.log(Z.slice(0,4), Z[255]);
