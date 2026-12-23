/** Text from a source that writes its labels as HTML. */
export const plainText = (value: unknown) => {
  const text=String(value ?? ''), output:string[]=[]
  for(let index=0;index<text.length;index++) {
    if(text[index]==='<' && /[A-Za-z/!]/.test(text[index+1] ?? '')) {
      const end=text.indexOf('>',index+2)
      if(end<0){output.push(text.slice(index));break}
      index=end;continue
    }
    output.push(text[index])
  }
  return output.join('').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&nbsp;',' ').replaceAll('&amp;','&')
}
