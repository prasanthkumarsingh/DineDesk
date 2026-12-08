using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Runtime.InteropServices;
using System.ComponentModel;
public class HubService : ServiceBase {
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int infoClass,IntPtr info,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 IntPtr job;
 Process child;
 volatile bool stopping;
 public HubService(){ServiceName="DineDeskHub";CanStop=true;}
 static void Log(string message){try{string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),"DineDesk","hub","logs");Directory.CreateDirectory(dir);string file=Path.Combine(dir,"service-host.log");if(File.Exists(file)&&new FileInfo(file).Length>1024*1024){string old=file+".previous";if(File.Exists(old))File.Delete(old);File.Move(file,old);}File.AppendAllText(file,DateTime.UtcNow.ToString("o")+" "+message+Environment.NewLine);}catch{/* Event Viewer still records service startup failure if the log directory is inaccessible. */}}
 protected override void OnStart(string[] args){
  try{StartHub(args);}catch(Exception error){Log("START FAILED: "+error.GetType().Name+": "+error.Message+" HRESULT="+error.HResult);throw;}
 }
 void StartHub(string[] args){
  string mode=args.Length==1 && (args[0]=="inspect-removal" || args[0]=="release-counter") ? args[0] : "";
  if(mode=="")Log("Starting service host; process bits="+(IntPtr.Size*8));
  string root=AppDomain.CurrentDomain.BaseDirectory;
  var info=new ProcessStartInfo(Path.Combine(root,"node.exe"),"\""+Path.Combine(root,"hub.cjs")+"\" "+mode);
  info.UseShellExecute=false;info.CreateNoWindow=true;info.WorkingDirectory=root;
  info.EnvironmentVariables["DINEDESK_INSTALLED"]="1";
  info.RedirectStandardError=true;info.RedirectStandardOutput=true;
  child=new Process();child.StartInfo=info;
  // Only early bootstrap output reaches these streams: the running hub writes its own hub.log.
  child.ErrorDataReceived+=(s,e)=>{if(e.Data!=null)Log("Runtime stderr: "+e.Data);};
  child.OutputDataReceived+=(s,e)=>{if(e.Data!=null)Log("Runtime stdout: "+e.Data);};
  child.Exited+=(s,e)=>{if(!stopping&&mode==""){Log("Hub runtime exited; exit code="+child.ExitCode);Environment.Exit(1);}};
  job=CreateJobObject(IntPtr.Zero,null);
  IntPtr limits=Marshal.AllocHGlobal(144);
  try{for(int i=0;i<144;i++)Marshal.WriteByte(limits,i,0);Marshal.WriteInt32(limits,16,0x2000);
   if(job==IntPtr.Zero||!SetInformationJobObject(job,9,limits,144))throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot configure service job");
  }finally{Marshal.FreeHGlobal(limits);}
  if(!child.Start())throw new Exception("Cannot start hub runtime");
  if(!AssignProcessToJobObject(job,child.Handle)){int code=Marshal.GetLastWin32Error();child.Kill();throw new Win32Exception(code,"Cannot supervise hub process");}
  child.BeginErrorReadLine();child.BeginOutputReadLine();child.EnableRaisingEvents=true;
  if(mode=="")Log("Hub runtime launched; pid="+child.Id);
 }
 protected override void OnStop(){stopping=true;if(child!=null&&!child.HasExited){child.Kill();child.WaitForExit(15000);}}
 public static void Main(){ServiceBase.Run(new HubService());}
}
