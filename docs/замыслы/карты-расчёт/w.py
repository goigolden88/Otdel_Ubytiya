from t import *
import random,collections
C=dict(ban2=('fake','hide'),trip='loan',when=(1,),cardset=('back','trip','check'))
def party(n,N,seed,me,D):
    PP=dict(h.P,**D); rng=random.Random(seed); S=collections.Counter(); w=0; styles=['paper','risk','trade','faker','careful','mixed']
    for k in styles:
        for hh in ('honest','never'): h.BOTS[k+' '+hh]=h.BOTS[k]; h.HONOR[k+' '+hh]=hh
    for _ in range(N):
        st=[me]+[k+(' never' if rng.random()<.5 else ' honest') for k in rng.sample(styles,n-1)]; a,_,x,_=h.game(st,rng,PP); w+=a==0
        for nm,k in (('взял',f'взял расписку {me}'),('дал',f'дал расписку {me}'),('обманут',f'обманут {me}'),('иск за столом','иски')): S[nm]+=x[k]; S['%'+nm]+=x[k]>0
    return w/N,{k:v/N for k,v in S.items()}
if __name__=='__main__':
    ns=(2,3,4,5,6); N=int(sys.argv[1])
    J=[(n,N,s,me,D) for me in sys.argv[2].split(',') for D in ({},C) for n in ns for s in (7,11)]
    with mp.Pool(2) as p: d=p.starmap(party,J,chunksize=1)
    i=0
    for me in sys.argv[2].split(','):
        for nm in ('было','карты'):
            r=d[i:i+10]; i+=10
            print(h.RUS[me],nm,'побед',' | '.join('%.0f/%.0f'%(100*r[2*k][0],100*r[2*k+1][0]) for k in range(5)))
            for key in ('дал','взял','%обманут','%иск за столом'): print('    ',key,' | '.join('%.2f/%.2f'%(r[2*k][1].get(key,0),r[2*k+1][1].get(key,0)) for k in range(5)),flush=True)
