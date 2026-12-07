import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

// Keep the actual output private: drivers can include credentials and synthetic data.
export function checkedProcess(command,args,options,expectedStatus,expectedPattern) {
  const result=spawnSync(command,args,{...options,encoding:'utf8',maxBuffer:1024*1024});
  assert.equal(Boolean(result.error),false,'process launch or timeout failure');
  assert.equal(result.signal,null,'process terminated by signal');
  assert.equal(result.status,expectedStatus,'unexpected process exit status');
  if(expectedPattern) assert.equal(expectedPattern.test((result.stdout??'')+'\n'+(result.stderr??'')),true,'expected diagnostic absent');
  return result;
}

export function isolatedEnvironment(ownerUrl,key) {
  const parent=process.env;
  return {PATH:parent.PATH,SystemRoot:parent.SystemRoot,TEMP:parent.TEMP,TMP:parent.TMP,
    EDENFORGE_MIGRATION_DATABASE_URL:ownerUrl,EDENFORGE_BACKUP_KEY:key};
}

// A broken harness must never mistake a timeout or failed launch for rejection.
export function verifyHarness() {
  assert.throws(()=>checkedProcess('definitely-not-an-edenforge-executable',[],{},1));
  assert.throws(()=>checkedProcess(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:50},1));
}
