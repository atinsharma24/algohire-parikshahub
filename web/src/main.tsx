import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
function App(){const [candidate,setCandidate]=useState('demo-token-1');const [status,setStatus]=useState('Choose a demo action.');
 async function run(path:string,method='GET',body?:unknown){try{const r=await fetch(path,{method,headers:{authorization:`Bearer ${candidate}`,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});setStatus(JSON.stringify(await r.json(),null,2));}catch(e){setStatus(String(e));}}
 return <main style={{maxWidth:760,margin:'4rem auto',fontFamily:'system-ui',padding:24}}><h1>ParikshaHub</h1><p>Local foundation · invented demo data</p><label>Demo candidate token <input value={candidate} onChange={e=>setCandidate(e.target.value)}/></label><p><button onClick={()=>run('/admissions/payments','POST')}>Pay exam fee</button>{' '}<button onClick={()=>run('/credentials/card')}>Check admit card</button></p><pre aria-live="polite">{status}</pre><p>Allocation is an administrator action. This screen covers payments and cards. Staff scanning, scoring and publication use the documented APIs.</p></main>;
}createRoot(document.getElementById('root')!).render(<App/>);
