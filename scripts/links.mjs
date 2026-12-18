import {readFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve,dirname} from 'node:path'
let checked=0
for(const file of execFileSync('git',['ls-files','-z','*.md'],{encoding:'utf8'}).split('\0').filter(Boolean)) {
  if (!existsSync(file)) continue // Git still lists unstaged deletions.
  for(const [,link] of readFileSync(file,'utf8').matchAll(/\]\(([^ )#]+)(?:#[^)]*)?\)/g)) {
    if (/^\w+:/.test(link)) continue
    checked++
    if(!existsSync(resolve(dirname(file),decodeURIComponent(link)))) {
      console.error(file,link)
      process.exitCode=1
    }
  }
}
console.log('Local paths checked',checked)
