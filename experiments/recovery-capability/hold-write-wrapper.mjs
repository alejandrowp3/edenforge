import {readFile as realReadFile,writeFile as realWriteFile} from 'node:fs/promises';
import {resolve} from 'node:path';
async function pause(event){
  if(!process.send)throw Error('Missing controlled test IPC');
  process.send({event});
  await new Promise((release,reject)=>{
    const timer=setTimeout(()=>reject(Error('Timed out awaiting test release')),60000);
    process.once('message',msg=>{clearTimeout(timer);if(msg==='release')release();else reject(Error('Unexpected test release'));});
  });
}
export async function readFile(path,...args){
  if(process.env.EDENFORGE_SPIKE_HOLD_READ_PATH && resolve(String(path))===resolve(process.env.EDENFORGE_SPIKE_HOLD_READ_PATH))
    await pause('before-artifact-read');
  return realReadFile(path,...args);
}
export async function writeFile(path,...args){
  if(process.env.EDENFORGE_SPIKE_HOLD_PATH && resolve(String(path))===resolve(process.env.EDENFORGE_SPIKE_HOLD_PATH)){
    await pause('before-artifact-write');
  }
  return realWriteFile(path,...args);
}
