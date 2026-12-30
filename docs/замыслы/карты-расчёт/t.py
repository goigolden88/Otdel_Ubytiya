import sys,time,multiprocessing as mp
import hsim as h
F=['paper','risk','trade','faker'];M='mixed'
def jobs(js,N,seeds=(7,11),proc=2,show=('переселением','расписки','иски','командировкой','карта: back','карта: trip','карта: check','справка себе')):
    with mp.Pool(proc) as p: d=p.starmap(h.deal_run,[(st,N,D,s) for _,st,D in js for s in seeds],chunksize=1)
    k=len(seeds)
    for q,(name,st,D) in enumerate(js):
        rs=d[q*k:q*k+k]; S=rs[0][2]
        print(f'{name:<22}',', '.join(f"{h.RUS[x]} {'/'.join('%.0f'%(r[0][x]*100) for r in rs)}" for x in dict.fromkeys(st)),f"| {h.minutes(S,len(st),N):.1f} мин |",', '.join(f"{x} {S[x]/N:.2f}" for x in show if S[x]),flush=True)
