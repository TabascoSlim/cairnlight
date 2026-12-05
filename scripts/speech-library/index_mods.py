import sys,re,glob,os
out=[]
for f in sorted(glob.glob(os.path.join(sys.argv[1],'*.xml'))):
    x=open(f,encoding='utf-8').read()
    pres=re.search(r'<title>Public Papers of the Presidents of the United States: ([^<(]+)',x)
    pres=pres.group(1).strip() if pres else '?'
    for b in re.findall(r'<relatedItem type="constituent".*?<extension>.*?</extension>',x,re.S):
        gid=re.search(r'<accessId>([^<]+)',b); t=re.search(r'<title>([^<]+)',b)
        d=re.search(r'<eventDate>([^<]+)',b); s=re.search(r'<start>(\d+)</start>\s*<end>(\d+)',b)
        if not gid or '-doc-' not in gid.group(1): continue
        pages=int(s.group(2))-int(s.group(1))+1 if s else 0
        out.append('\t'.join([d.group(1) if d else '', pres, gid.group(1), str(pages), t.group(1).replace('\n',' ') if t else '']))
open(sys.argv[2],'w').write('\n'.join(out)+'\n'); print(len(out))
