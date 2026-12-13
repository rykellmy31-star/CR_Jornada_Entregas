package com.crjornada.entregador;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
public class ReceiptProvider extends ContentProvider {
 public boolean onCreate(){return true;}
 File file(Uri u){String name=u.getLastPathSegment();if(name==null||!name.matches("receipt-[0-9]+\\.jpg")||!("/"+name).equals(u.getPath()))throw new SecurityException();File f=new File(getContext().getCacheDir(),name);if(!f.isFile())throw new SecurityException();return f;}
 public String getType(Uri u){file(u);return "image/jpeg";}
 public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.parseMode(mode));}
 public Cursor query(Uri u,String[] projection,String selection,String[] args,String order){File f=file(u);String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;MatrixCursor c=new MatrixCursor(cols);Object[] row=new Object[cols.length];for(int i=0;i<cols.length;i++){if(OpenableColumns.DISPLAY_NAME.equals(cols[i]))row[i]=f.getName();else if(OpenableColumns.SIZE.equals(cols[i]))row[i]=f.length();}c.addRow(row);return c;}
 public Uri insert(Uri u,ContentValues v){throw new SecurityException();}public int update(Uri u,ContentValues v,String s,String[] a){throw new SecurityException();}public int delete(Uri u,String s,String[] a){throw new SecurityException();}
}