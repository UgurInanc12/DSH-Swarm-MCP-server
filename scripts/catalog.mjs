import { readFileSync, writeFileSync } from 'node:fs'
const doc = readFileSync('docs/27_MCP_TOOL_SPECIFICATIONS.md','utf8').replaceAll('\r','')
const defs = JSON.parse(doc.split("### 1.1")[1].split('```json\n')[1].split('```')[0]).$defs
const tools = {}
for (const [,name,body] of doc.matchAll(/^### \d+\.\d+ `(dsh_\w+)`([\s\S]*?)(?=^### |(?![\s\S]))/gm)) {
  const part = body.split('**Input schema:**')[1]?.trim()
  try {
    const input = name === 'dsh_update_provider' ? structuredClone(tools.dsh_add_provider.input) : JSON.parse(part.replace(/^`+(json)?/,'').split('`')[0])
    if (name==='dsh_update_provider') {
      input.properties.expected_revision={type:'string'}
      input.properties.route_id.description='Existing configurable route'
    }
    tools[name]={input,scope:body.match(/Permissions:\*\* `(.*?)`/)[1],description:body.match(/Purpose:\*\* (.*)/)?.[1]}
  } catch(e) {console.log(name,part?.slice(0,55),e.message.slice(0,70))}
}
if(Object.keys(tools).length!==40)throw Error("Unexpected catalog size")
writeFileSync('src/catalog.json',JSON.stringify({defs,tools},null,2)+'\n')
