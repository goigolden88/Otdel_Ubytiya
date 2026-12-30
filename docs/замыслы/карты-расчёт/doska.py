# Общая колода: «Доска и Канцелярия» — опыты к docs/замыслы/Карты-доска-и-канцелярия.md. Запуск из этой папки: python3 doska.py <опыт> [партий] [ключ=значение …]
#   sverka — без карт и с прежним набором итоги обязаны сойтись с tools/sim.py и прежней копией; podglyad — боты не видят чужих закрытых карт
#   cena — средняя выгода карт по стилям (WORTH в hsim.py); stoly — доли путей; potok — сколько взято, сыграно, сгорело; vezenie — удача; odna — каждая карта отдельно; taktiki — один против смешанных
import sys,os,math,random,collections,multiprocessing as mp,importlib.util
import hsim as h
BASE=dict(trip='loan',ban2=('fake','hide'))
V=dict(было={},набор=dict(BASE,cardset=('back','trip','check'),when=(1,)),втёмную=dict(BASE,draft='blind'),ряд=dict(BASE,draft='row',seize_open=True),оба=dict(BASE,draft='both'))
F=['paper','risk','trade','faker'];M='mixed'
TABLES=[F,F+[M],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],[M,'novice'],[M]*2,[M]*3,[M]*4,[M]*5,[M]*6]
def par(f,js):
    with mp.Pool(4) as p: return p.starmap(f,js,chunksize=1)
def chunk(st,N,D,seed):                                  # место 0 — st[0]: итоги по местам, баллы, карты
    log=[];rng=random.Random(seed);S=collections.Counter();PP=dict(h.P,**D,log=log)
    for _ in range(N): o=list(st[1:]);rng.shuffle(o);S.update(h.game([st[0]]+o,rng,PP)[2])
    return log,S
def many(jobs,N,parts=4):                                # [(стол, правила)] -> [(журнал, счётчики)], у всех одни и те же зёрна
    d=par(chunk,[(st,N//parts,D,101+k) for st,D in jobs for k in range(parts)]); out=[]
    for q in range(len(jobs)):
        S=collections.Counter();log=[]
        for l,s in d[q*parts:(q+1)*parts]: log+=l;S.update(s)
        out.append((log,S))
    return out
won=lambda log,i=0: 100*sum(w==i for w,_,_ in log)/len(log)
edge=lambda log: sum(p[0]-sum(p[1:])/(len(p)-1) for _,p,_ in log)/len(log)   # на сколько баллов место 0 выше среднего соседа
if __name__=='__main__':
    what=sys.argv[1]; N=int(sys.argv[2]) if len(sys.argv)>2 and sys.argv[2].isdigit() else 2000
    kv=dict(a.split('=',1) for a in sys.argv[2:] if '=' in a); X={k:eval(v) for k,v in kv.items() if k not in ('v','n','t')}
    vs=[v for v in kv.get('v','втёмную,ряд,оба').split(',')]; ns=[int(x) for x in kv.get('n','2,3,4,5').split(',')]
    for v in V: V[v]=dict(V[v],**X) if v not in ('было','набор') else V[v]
    if what=='sverka':
        spec=importlib.util.spec_from_file_location('simgame',os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../../tools/sim.py')); g=importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
        same=sum(h.deal_run(st,N,{},s)==g.deal_run(st,N,{},s) for st in TABLES for s in (7,11)); print('без карт =',"tools/sim.py:",same,'из',2*len(TABLES),'столов')
        if 'old' in kv:
            spec=importlib.util.spec_from_file_location('old',X['old']); o=importlib.util.module_from_spec(spec); spec.loader.exec_module(o)
            print('прежний набор = прежней копии:',sum(a[:2]==b[:2] and all(a[2][k]==v for k,v in b[2].items()) for st in TABLES for a,b in [(h.deal_run(st,N,V['набор'],7),o.deal_run(st,N,V['набор'],7))]),'из',len(TABLES))
    if what=='podglyad':
        for v in vs: print(v,'с маской и без неё совпало:',sum(h.deal_run(st,N,V[v],7)==h.deal_run(st,N,dict(V[v],mask=True),7) for st in TABLES),'из',len(TABLES))
    if what=='cena':
        for v in vs:
            S=collections.Counter()
            for r in par(h.deal_run,[(st,N,V[v],s) for st in (F,F+[M],F[:3],[M]*4,['paper','trade','faker'],['risk','trade','faker']) for s in (7,11)]): S.update(r[2])
            for x in F+[M]: print(v,f'{h.RUS[x]:<10}',', '.join(f"{k} {S[f'выгода {x} {k}']/max(1,S[f'сыграл {x} {k}']):.1f}×{S[f'сыграл {x} {k}']}" for k in h.CARDS))
    if what=='stoly':
        T=[TABLES[int(i)] for i in kv['t'].split(',')] if 't' in kv else TABLES[:13]
        d=par(h.deal_run,[(st,N//2,V[v],s) for st in T for v in vs for s in (7,11)]); q=0
        for st in T:
            for v in vs:
                a,b=d[q:q+2];q+=2; print(f'{len(st)} {v:<8}',', '.join(f'{h.RUS[x]} {50*(a[0][x]+b[0][x]):.0f}' for x in dict.fromkeys(st)),f'| {(h.minutes(a[2],len(st),N//2)+h.minutes(b[2],len(st),N//2))/2:.1f} мин',flush=True)
    if what=='potok':
        d=par(h.deal_run,[([M]*n,N,V[v],7) for v in vs for n in ns]);q=0
        for v in vs:
            for n in ns:
                S=d[q][2];q+=1;c=lambda k:S[k]/N
                pl=sum(c('карта: '+k) for k in h.CARDS);tk=c('взято: открыто')+c('взято: втёмную')
                print(f'{v:<8} {n}: взято {tk:.1f} (втёмную {100*c("взято: втёмную")/max(tk,.01):.0f} %), сыграно {pl:.1f}, сдано {c("сдано за печать"):.1f}, сгорело {c("карт на руке в конце"):.1f}, рука полна {c("не взял: рука полна"):.1f}, сброшено {c("сброшено лишних"):.1f}, нет карт {c("не взял: нет карт"):.2f}, перетасовок {c("перетасовок"):.2f} | {h.minutes(S,n,N):.1f} мин | сыграно: '+', '.join(f'{k} {c("карта: "+k):.2f}/{c("взяли "+k):.2f}' for k in h.CARDS)+f' | себе {c("справка себе"):.2f}, силу утратило: справка {c("силу утратила справка"):.2f}, вето {c("силу утратило вето"):.2f}, ничего {c("силу утратило ничего"):.2f}, переселений {c("переселением"):.1f}, папок {c("приписки")+c("в сейф"):.1f}, расписок {c("расписки"):.1f}',flush=True)
    if what=='pervyi':                                   # кто берёт первым: стиль с наименьшим счётом на виду — и часто ли это на деле лидер
        for v in vs:
            for st in (F,F+[M],['paper','faker'],[M]*4):
                S=par(h.deal_run,[(st,N,V[v],7)])[0][2]; print(v,len(st),', '.join(f"{h.RUS[x]} {100*S['первый '+x]/S['раздач']:.0f}" for x in dict.fromkeys(st)),f"% первых; первый на деле лидер {100*S['первый — лидер']/S['раздач']:.0f} %; лидер середины выиграл {100*S['лидер середины выиграл']/N:.0f} %",flush=True)
    if what=='vezenie':                                  # трое расчётов: чей набор карт был лучше; то же место с удачным и неудачным раскладом; сила против новичка
        for v in vs:
            for n in ns:
                a,up,dn=many([([M]*n,V[v]),([M]*n,dict(V[v],fate=(0,1))),([M]*n,dict(V[v],fate=(0,-1)))],N)
                b=[0,0,0]
                for w,p,g in a[0]:
                    t=[sum(h.WORTH[M][k] for k in x) for x in g]
                    if max(t)==min(t): continue
                    b[0]+=1;b[1]+=t[w]==max(t) and 1/1;b[2]+=t[w]==min(t)
                print(f'{v:<8} {n}: честная {100/n:.0f} | расклад удачный {won(up[0]):.1f} ({edge(up[0]):+.1f} б.), неудачный {won(dn[0]):.1f} ({edge(dn[0]):+.1f} б.)',flush=True)
    if what=='odna':                                     # место 0 получает ровно один вид: одной картой в третьем квартале (подарок) или вместо каждой взятой
        for v in vs:
            for n in ns:
                ks=[k for k in h.CARDS if n>2 or k!='trip']
                d=many([([M]*n,V[v])]+[([M]*n,dict(V[v],gift=(0,k,2))) for k in ks]+[([M]*n,dict(V[v],only_card=(0,k))) for k in ks],N)
                print(f'{v:<8} {n}: основа {won(d[0][0]):.1f} ({edge(d[0][0]):+.2f} б.) | лишняя одна:',', '.join(f'{k} {won(d[1+q][0]):.1f} ({edge(d[1+q][0])-edge(d[0][0]):+.2f})' for q,k in enumerate(ks)),'| вместо каждой:',', '.join(f'{k} {won(d[1+len(ks)+q][0]):.1f} ({edge(d[1+len(ks)+q][0])-edge(d[0][0]):+.2f})' for q,k in enumerate(ks)),flush=True)
    if what=='styli':                                    # то же по стилям: основа для WORTH
        T=dict(paper=F,risk=['risk','paper','trade','faker'],trade=['trade','paper','risk','faker'],faker=['faker','paper','risk','trade'],mixed=[M]*4)
        for v in vs:
            d=many([(T[x],dict(V[v],**({'gift':(0,k,2)} if k else {}))) for x in kv['t'].split(',') for k in ['']+h.CARDS],N);q=0
            for x in kv['t'].split(','): r=d[q:q+7];q+=7; print(v,f'{h.RUS[x]:<10} {won(r[0][0]):.1f} |',', '.join(f'{k} {won(r[1+z][0])-won(r[0][0]):+.1f} ({edge(r[1+z][0])-edge(r[0][0]):+.2f})' for z,k in enumerate(h.CARDS)),flush=True)
    if what=='taktiki':
        ts=kv['t'].split(',')
        for v in vs:
            d=many([([t]+[M]*(n-1),V[v]) for t in ts for n in ns],N)
            for q,t in enumerate(ts): print(f'{v:<8} {h.RUS.get(t,t):<24}',' | '.join(f'{n}: {won(d[q*len(ns)+z][0]):.1f}' for z,n in enumerate(ns)),flush=True)
