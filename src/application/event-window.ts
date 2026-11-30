/** 有界诊断窗口：覆盖内存副本但不重置累计计数，权威落盘审计由调用方负责。 */
export class EventWindow<T> {
  private readonly values:T[]=[];
  private cursor=0;
  private count=0;
  constructor(readonly limit=4096){if(!Number.isSafeInteger(limit)||limit<1||limit>1000000)throw new Error('EVENT_LIMIT_INVALID');}
  get total():number{return this.count;}
  push(value:T):void{
    if(this.values.length<this.limit)this.values.push(value);
    else{this.values[this.cursor]=value;this.cursor=(this.cursor+1)%this.limit;}
    this.count++;
  }
  snapshot():T[]{return this.cursor===0?[...this.values]:[...this.values.slice(this.cursor),...this.values.slice(0,this.cursor)];}
  stats(){return {limit:this.limit,retained:this.values.length,total:this.count,dropped:this.count-this.values.length};}
}
